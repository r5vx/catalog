/**
 * Builds data/archive-sports.json from Internet Archive's sports video collections: Sports Videos
 * (https://archive.org/details/sports), Sports and Sporting Television (recorded TV, without its
 * wrestling subcollection that duplicates most of Sports Videos) and VHS Sports. Full matches,
 * fights and races that are complete uploads, so Live TV -> Replays can list and play them through
 * the relay.
 *
 *   node scripts/build-archive-sports.mjs
 *
 * Everything in the collection that looks like a complete event is considered, not only a few
 * single-file MP4s:
 *   - MP4 uploads (original or Archive's smaller H.264 derivative), one complete file per event;
 *   - HLS uploads (Formula Replays' races, whose video is one .m3u8 playlist of TS pieces).
 * The playlist's length is read from its EXTINF entries and kept on the row so the player knows
 * the length before opening it.
 *
 * Excluded: highlights, previews, interviews, podcasts, practice/qualifying sessions, pre/post
 * shows, multi-part seasons and 24-hour stream archives, picks and clips. Anything whose item has
 * several different-length full videos is skipped too (it may hold two shows, or half a match).
 *
 * Optional: ARCHIVE_CACHE=<folder> keeps metadata and playlists between runs, and the script takes
 * `--only <sport>` filters (a debugging aid).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'archive-sports.json');
const CACHE = process.env.ARCHIVE_CACHE || '';
const UA = 'Catalog/4 (sports replay archive; https://github.com/r5vx/catalog)';
const WAIT = (ms) => new Promise((done) => setTimeout(done, ms));
const decodeEntities = (value) => String(value ?? '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all, name) => {
	const key = String(name).toLowerCase();
	if (key === 'amp') return '&';
	if (key === 'lt') return '<';
	if (key === 'gt') return '>';
	if (key === 'quot') return '"';
	if (key === 'apos') return "'";
	if (key === 'nbsp') return ' ';
	const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
	return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
const clean = (value) => decodeEntities(String(value ?? '')).replace(/\s+/g, ' ').trim();
const onlyArg = process.argv.indexOf('--only');
const ONLY = onlyArg > 0 ? new Set(String(process.argv[onlyArg + 1] || '').split(',').filter(Boolean)) : null;

/* ------------------------------------------------------------------ things that aren't an event */

const BAD_TITLE = /\b(highlights?|top\s*\d+|compilation|skills?|tribute|promo|trailer|teaser|preview(?:s|ed)?|previo|previa|pr[e?]via|predictions?|incomplete|partial|condensed|quick[- ]?cut|snippet|postgame|pregame|interviews?|press conference|presser|documentar(?:y|ies)|theme|anthem|songs?|music|podcast|review|reaction|breakdown|analysis|ranking|clips?|shorts|drills?|practice|training|tutorial|vlog|ceremony|awards?|news|talk show|radio|recap|post[- ]?game show|pre[- ]?game show|protest\w*|booed|cheered|shocked|trump|biden|liberals?|conservatives?|maga|politics|political|rally|speech|watchalong|watch along|fan cam|fancam|photos?|slideshow|movie|film|gameplay|walkthrough|simulation|figures?|toy|collectibles|rumors?|history of|2k\d+|nba live\s*\d+|madden(?:\s*nfl)?\s*'?\d{0,2}|ncaa\s+(?:football|basketball|march madness)\s*\d{2}|tournament of legends|pro strategy football|playstation(?:\s*[2345])?|ps[2345]|xbox(?:\s*(?:360|one|series))?|end of game|end only|wcs sports connection|coaches? show|video game|going buoy|smack battles|ea (?:sports|ufc|barbarians|maulers)|nascar fantasy|jackie robinson story|sports talk|festejos?|parte\s+[1-9]|celebration|sportsball|pre[- ]?game|post[- ]?game|(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:full\s+)?matches|multiple events|match fixers|transhuman|klay worlds?|klay_world|micro machines|strat-o-magic|home run derby|greatest finishes|nascar for kids|explains nascar|pinball|longplay|ready to rumble|game that kills|know your role|we are duke|premium issue|sneak peak|sneak peek|mind control|psyop|all goals|new life|edp445|super friends|ethiopian|timket|bikini bottom|mystery object|shameful|super bowl mess|sermon|church|sports opinion|opening ceremon\w*|closing ceremon\w*|post[- ]?games? special|drama\s*alert|mr\s*beast|celebrity deathmatch|analyzes|twitch|world series fix|black sox|vol(?:ume)?\.?\s*[1-9]\d*|part\s+[1-9]\d*)\b|ハイライト|ダイジェスト/i;
const BAD_FILE = /\b(twitch|pre[- ]?match|post[- ]?match|pre[- ]?game|post[- ]?game|pregame|postgame|partial|incomplete|condensed|quick[- ]?cut|end[- ]?only|trophy|celebration|relato|relatos|radio|highlights?|preview|previo|previa|pr[e?]via|build[- ]?up|analysis|review|interview|press|awards?|opening ceremony|closing ceremony|half[- ]?time|show|pre[- ]?show|post[- ]?show|watchalong|watch along|reaction|fan cam|trailer|podcast|practice|qualifying|qualy|fp\s*\d|hyperpole|sprint|shootout|warm[- ]?up|presser|behind the scenes|documentar(?:y|ies)|extras?|promo|commercials?|vlog|snippet|2k\d+|madden(?:\s*nfl)?\s*'?\d{0,2}|ncaa\s+(?:football|basketball|march madness)\s*\d{2}|gameplay|tournament of legends|video_ts|vts[_\s-]*\d+[_\s-]*\d+|title[_\s-]*\d+|pt\.?[_\s-]*[1-9]\d?|partie[_\s-]*[1-9]|teil[_\s-]*[1-9])\b|(?:^|[\s_-])fp[0-9]+(?:$|[\s_.-])/i;
const BAD_FILE_TEXT = /(?:^|[\s_(/.-])(?:twitch|pre[- ]?match|post[- ]?match|pre[- ]?game|post[- ]?game|pregame|postgame|partial|incomplete|condensed|quick[- ]?cut|end[- ]?only|trophy|celebration|relatos?|radio|highlights?|preview|previo|previa|pr[e?]via|build[- ]?up|analysis|review|interview|press|awards?|opening ceremony|closing ceremony|half[- ]?time|pre[- ]?show|post[- ]?show|watchalong|watch along|reaction|fan ?cam|trailer|podcast|practice|qualifying|qualy|fp\s*\d|hyperpole|sprint|shootout|warm[- ]?up|presser|behind the scenes|documentar(?:y|ies)|extras?|promo|commercials?|vlog|snippet|2k\d+|madden(?:\s*nfl)?\s*'?\d{0,2}|ncaa\s+(?:football|basketball|march madness)\s*\d{2}|gameplay|tournament of legends|video_ts|vts[_\s-]*\d+[_\s-]*\d+|title[_\s-]*\d+|pt\.?[_\s-]*[1-9]\d?)(?:$|[\s_)/.-])|(?:^|[\s_/.-])fp[0-9]+(?:$|[\s_/.-])/i;
/** A file that is only a piece of an event: halves, periods, quarters, parts, multi-part rips, "extras", in the languages the uploads use. */
const SEGMENT_ONLY = /(?:^|[^a-z0-9])(?:(?:first|second|third|1st|2nd|3rd|primer|primera|segundo|segunda|tercer|tercera|premi[eè]re|deuxi[eè]me|erste|zweite|primo|secondo)[\s_.-]*(?:half|period|quarter|tiempo|parte|mitad|temps|partie|halbzeit|tempo|met[aà])|half[\s_.-]*[12]|part[\s_.-]*[1-9]|partie[\s_.-]*[1-9]|teil[\s_.-]*[1-9]|parte[\s_.-]*[1-9]|period[\s_.-]*[1-4]|quarter[\s_.-]*[1-4]|extra[\s_.-]*time|penalties|penalty[\s_.-]*shootout|disc[\s_.-]*\d|cd[\s_.-]*\d|pt\.?[\s_.-]*[1-9]\d?|title[\s_.-]*\d+|vts[\s_.-]*\d+[\s_.-]*\d+|video_ts|avseq\d+|[123](?:ra|da|era|do|to|er|re|e|st|nd|rd)?[\s_.-]*(?:parte|tiempo|temps|partie|mitad|half|period|quarter)|\(\s*[1-9]\s*\)|[12]t)(?=$|[^a-z0-9])/i;
const PART_WORD = /\b(?:part|parte)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/i;
const HLS_ONLY_NAME = /(?:^|[\s_(/.-])(?:audio|fp\s*\d+|practice\d*|qualifying|qualy|sprint|shootout|testing|test|warmup|highlights?|onboard|livetiming)(?:$|[\s_)/.-])/i;
const DOCS = /\b(architects? of|inside story|greatest races|drive to survive|how the \d{4} season|livetiming|live timing|season review|documentary|behind the scenes|making of)\b/i;

const GROUPS = [
	{
		key: 'wrestling',
		sport: 'fighting',
		label: 'Full event',
		threshold: 20,
		limit: 3200,
		text: /(?:\bwrestl(?:ing|er|ers)?\b|\baew\b|all elite wrestling|\bnjpw\b|new japan pro|\bstardom\b|\broh\b|ring of honor|\bimpact wrestling\b|\bnoah\b|pro wrestling noah|\bajpw\b|all japan pro|\bwcw\b|\btna\b|\bmlw\b|major league wrestling|\bnwa\b|national wrestling alliance|\bajw\b|all japan women|\btjpw\b|tokyo joshi|\bzero-?1\b|oz academy|dragon gate|\bbjw\b|big japan|\bddt\b|pro wrestling wave|ice ribbon|seadlinnng|\bgcw\b|game changer wrestling|\bccw\b|championship wrestling|\bewp\b|\bprogress wrestling\b|\brevpro\b|\bwcpw\b|\bdefy\b|beyond wrestling|\bhouse of glory\b|world wonder ring)/i,
		title: /.+/,
		excludeTitle: /\b(documentary|dark side of the ring|other side of the ring|tales from the territories|heels|steve watches|tribute|memorial service|funeral|interview|podcast|shoot interview|reaction|review|highlights?|top \d+|countdown|ranking|rankings|preview|pre[- ]?show|preshow|post[- ]?show|postshow|press conference|presser|media call|conference call|awards?|hall of fame|year in review|compilation|absolute best|theme song|entrance|trailer|teaser|watch along|watchalong|fan cam|fancam|photos?|gameplay|simulation|wwe 2k|fire pro|figures|toy|collectibles|rumors?|fantasy booking|recap show|kickoff show|backstage|opening|intro|bumper|commercial|promo|vignette|virtual|media scrum|post[- ]?event|pre[- ]?event|roast of|350 days|dokumentation|wrestle ?master ?class|masterclass|backyard|owls reffing|for windos|best of terry|best of .* in japan|unreleased volume)\b|backyard|\bbest of (?!the super)|\bnjpw rivals\b|\brivals,? episode/i
	},
	{
		key: 'motorsport',
		sport: 'motorsport',
		label: 'Full race',
		threshold: 25,
		limit: 1000,
		matchIdentifier: true,
		text: /\bf1\b|formula 1|formula one|formula e|formula renault|formula 2|formula 3|grand prix|grandprix|motogp|moto2|moto3|indycar|indy car|supercars|\bwec\b|le mans|imsa|daytona|nascar|rally|dakar|superbike|motocross|supercross|\bbtcc\b|\bdtm\b|\bwrc\b|gt world|blancpain|n[uü]rburgring|pikes peak|trans-am|transam|sprint car|world of outlaws|drag racing|nhra|super gt|super formula|touring car|\buscc\b/i,
		title: /(race|grand prix|grandprix|\bgp\b|round\s*\d+|r\d{2}\b|le mans|daytona|indycar|supercars|motogp|formula|superbike|rally|motocross|supercross|nascar|imsa|btcc|dtm)/i,
		// ("formulareplays" is in every Formula Replays title, practice and qualifying too: ignored by `title`.)
		titleFor: (title) => title.replace(/formulareplays?/gi, ' '),
		excludeTitle: /(?:practice|qualifying|qualy|\bqf\b|\bq[123]\b|sprint|shootout|fast nine|fast six|hyperpole|testing|test day|preseason|pre-season|roar before|highlights?|season|complete|ongoing|livetiming|live timing|coverage|backup|episode|race to perfection|stardom|ajw|wrestl\w*|free practice|warm[- ]?up|grid|paddock|preview|review|analysis|onboard|pole|documentary|behind the scenes|crash|compilation|top \d+|architects? of|inside story|greatest races|drive to survive|how the \d{4}|fp\s*\d+|fp\d+|in30|formula\s*[23]|f[23](?:feature|sprint|race)|qual\b|qualifying\b|all[- ]the[- ]formula|all races|every race|race collection|races from|1949|1950 to)/i,
		excludeText: /\b(wrestling|stardom|aew|wwe|njpw|boxing|swimming|athletics)\b/i
	},
	{
		key: 'football',
		sport: 'football',
		label: 'Full game',
		threshold: 55,
		limit: 900,
		text: /\bnfl\b|super ?bowl|american football|college football|ncaa football|\bcfl\b|\bbowl\b|rose bowl|fiesta bowl|orange bowl|sugar bowl|peach bowl|cotton bowl|citrus bowl|gator bowl|outback bowl|liberty bowl|holiday bowl|alamo bowl|independence bowl|music city bowl|pinstripe bowl|las vegas bowl|sun bowl|arizona bowl|new mexico bowl|military bowl|boca raton bowl|bahamas bowl|camellia bowl|new orleans bowl|armed forces bowl|heart of dallas bowl|myrtle beach bowl|fenway bowl|gasparilla bowl|birmingham bowl|lendingtree bowl|quick lane bowl|dukes mayo bowl|cheez-it bowl|citrus bowl|sec championship|big ten championship|acc championship|big 12 championship|pac-12 championship|national championship game|superbowl/i,
		title: /(\bvs?\.?\b|\bv\b|@|\bat\b|bowl|championship|final|classic|game)/i,
		excludeTitle: /\b(varsity|high school|youth|middle school|junior high|highlights?|recap|preview|show|documentary|miscellaneous|various|volume|vol\.?|episode|top \d+|countdown|greatest|follies|bloopers|commercials?|ads|simulation|video game|custom league|madden|field hockey|ice hockey|tailgate|workshop|permitting|licensing)\b|dvd transfer 1(?:3[0-9]|4[0-9]|5[0-5])\b/i,
		excludeText: /soccer|uefa|fifa|world cup|champions league|f[uú]tbol|futebol|premier league|la liga/i
	},
	{
		key: 'baseball',
		sport: 'baseball',
		label: 'Full game',
		threshold: 60,
		limit: 600,
		text: /\bbaseball\b|\bmlb\b|world series|\bnpb\b|minor league|college world series/i,
		title: /(\bvs?\.?\b|\bv\b|@|\bat\b|final|game\s*\d|game|world series|all[- ]?star|playoff|championship|classic)/i,
		excludeTitle: /\b(practice|skills?|highlights?|bloopers|follies|documentary|show|interview|podcast|radio|spring training|all[- ]?star|home run derby|clinic|training|lessons?|youth|high school|varsity|college world series|poker|darts|softball|little league|draft|cards?|memorabilia|top \d+|countdown|greatest|movie|film|biography|ken burns|incomplete|partial|clips?|cspan|black sox|world series fix)\b/i,
		excludeText: /\bpoker\b|\bdarts\b/i
	},
	{
		key: 'basketball',
		sport: 'basketball',
		label: 'Full game',
		threshold: 50,
		limit: 700,
		text: /\bbasketball\b|\bnba\b|wnba|ncaa.{0,12}basket|euroleague|\bnbl\b|\bacb\b|march madness|final four|ncaa tournament/i,
		title: /(\bvs?\.?\b|\bv\b|@|\bat\b|final|finals|game\s*\d|playoff|round|championship|tournament|all[- ]?star game|march madness|final four)/i,
		excludeTitle: /\b(practice|skills?|camp|youth|high school|varsity|all[- ]?star|shootaround|drills?|training|highlights?|mixtape|tribute|profile|documentary|show|interview|classic|top \d+|clinic|exhibition|scrimmage|open run|pro am|selection show|bracket|dunk contest|three[- ]point|slam dunk|media day|incomplete|partial|clips?)\b/i,
		excludeText: /\b(water polo|volleyball|netball|softball|baseball|football|soccer|hockey|lacrosse)\b/i
	},
	{
		key: 'hockey',
		sport: 'hockey',
		label: 'Full game',
		threshold: 55,
		limit: 450,
		text: /\bhockey\b|\bnhl\b|\bkhl\b|stanley cup|world junior|\bahl\b|\bshl\b|\bliiga\b/i,
		title: /(\bvs?\.?\b|\bv\b|@|\bat\b|final|game\s*\d|game|round|playoff|championship)/i,
		excludeTitle: /\b(pickup|pond|underwater|youth|squirt|peewee|girls|women|drills?|training|skills|highlights?|promo|senior|beer league|street|ball hockey|floorball|field hockey|prospects camp|show|interview|documentary|classic|all[- ]?star|skills competition|draft|clinic|camp|spring|incomplete|partial|clips?)\b|(?:^|\s)(?:1st|2nd|3rd)\s+period\b/i,
		excludeText: /\bpickup\b|pond hockey|street hockey|ball hockey|floorball|field hockey|underwater/i
	},
	{
		key: 'tennis',
		sport: 'tennis',
		label: 'Full match',
		threshold: 40,
		limit: 300,
		text: /\btennis\b|wimbledon|us open|french open|australian open|\batp\b|\bwta\b|davis cup|billie jean king cup|roland garros/i,
		title: /(\bvs?\.?\b|\bv\b|final|round|quarter|semi|championship|match|davis cup|billie jean king)/i,
		excludeTitle: /\b(highlights?|skills?|training|lessons?|tips?|beginners?|doubles? drill|documentary|show|interview|classic|incomplete|partial|clips?|legends?|greatest|top \d+|best|ads?|commercials?|review|preview|draw|podcast|hockey|boys)\b/i
	},
	{
		key: 'golf',
		sport: 'golf',
		label: 'Full event',
		threshold: 60,
		limit: 150,
		text: /\bgolf\b|\bpga\b|masters tournament|british open|open championship|ryder cup|u\.?s\.? open/i,
		title: /(round|final|championship|open|masters|pga|ryder|tournament|day\s*\d)/i,
		excludeTitle: /\b(highlights?|classic|shows?|various|channel|lessons?|tips?|documentary|movie|biography|collection|episode|vol\.?|volume|incomplete|partial|clips?|top \d+|greatest|preview|review|podcast|swing|drills?|training|skills?|equipment|club|gear)\b/i,
		excludeText: /\bxcorps\b|disc golf/i
	},
	{
		key: 'rugby',
		sport: 'rugby',
		label: 'Full match',
		threshold: 50,
		limit: 300,
		text: /\brugby\b|\bafl\b|australian football|australian rules/i,
		title: /(\bvs?\.?\b|\bv\b|final|round|match|championship|world cup|cup)/i,
		excludeTitle: /\b(school|youth|junior|sevens?|highlights?|tournament raises|fundraiser|documentary|show|interview|incomplete|partial|clips?|top \d+|high school|kids?)\b/i,
		excludeText: /\bwomen's rugby tournament in britain raises funds\b|\bhigh school\b|\bschool\b/i
	},
	{
		key: 'olympics',
		sport: 'olympics',
		label: 'Full event',
		threshold: 40,
		limit: 160,
		text: /olympic/i,
		title: /(coverage|final|finals|game|games|match|vs|vs\.|round|championship|medal|ceremony|day\s*\d|event|race)/i,
		excludeTitle: /\b(bid|torch relay|documentary|highlights?|interview|preview|promo|movie|film|science|incomplete|partial|clips?|top \d+|greatest|story|stories|history|museum|collector|pin|stamp|coin|vhs recording|woc|commercial|ads?)\b/i
	},
	{
		key: 'boxing',
		sport: 'fighting',
		label: 'Full fight',
		threshold: 10,
		limit: 320,
		text: /\bboxing\b|muhammad ali|mike tyson|floyd patterson|sonny liston|max baer|james braddock|tyson fury|deontay wilder|rocky marciano|joe louis|jack dempsey|gene tunney|max schmeling|joe frazier|george foreman|sugar ray|marvin hagler|thomas hearns|roberto duran|julio cesar chavez|oscar de la hoya|manny pacquiao|floyd mayweather|anthony joshua|tyson fury|evander holyfield|lennox lewis|riddick bowe|larry holmes|wladimir klitschko|vitali klitschko|canelo|gennadiy golovkin|katie taylor|amanda nunes/i,
		title: /(\bvs?\.?\b|\bv\b|\bfight\b)/i,
		excludeTitle: /\b(mixed martial|ufc|mma|kickbox\w*|muay thai|sumo|wrestling|aew|wwe|njpw|stardom|roh|impact|noah|ajpw|ajw|wcw|tna|kung ?fu|karate|taekwondo|judo|self[- ]?defense|martial arts|fitness|workout|training|technique|documentary|highlights?|tribute|interview|podcast|reaction|review|top \d+|countdown|compilation|beginners?|lessons?|skills?|academy|aula|defesa|defense|knockouts?|babe|babes|girls?|foxy|mud|celebrity|incomplete|partial)\b/i,
		excludeText: /\bkung ?fu\b|karate|taekwondo|self[- ]?defense|aula|academia/i
	},
	{
		key: 'cricket',
		sport: 'cricket',
		label: 'Full match',
		threshold: 60,
		limit: 50,
		text: /\bcricket\b|\bicc\b|\bcwc\b|\bipl\b|\bbbl\b|\bbig bash\b/i,
		title: /(\bvs?\.?\b|\bv\b|final|test|match|innings|t20|odi)/i,
		excludeTitle: /\b(highlights?|top\s*\d+|wickets? of|best (?:catches|moments|innings)|skills?|training|practice|incomplete|partial|clips?|music video|podcast|interview|show|documentary)\b/i
	},
	{
		key: 'soccer',
		sport: 'soccer',
		label: 'Full match',
		threshold: 65,
		limit: 1400,
		text: /world cup|champions league|\buefa\b|\bfifa\b|soccer|association football|\bfootball\b|f[uú]tbol|futebol|calcio|copa|euro 20\d\d|premier league|la ?liga|serie a|bundesliga|ligue 1|conmebol|libertadores|eredivisie|\bmls\b|liga mx|brasileir|lpf|primeira liga|efl|fa cup|copa del rey|dfb[- ]?pokal|coppa italia|coupe de france|afc\b|caf\b|concacaf|gold cup|asian cup|nations league|club world cup|community shield|supercopa|troph[eé]e des champions/i,
		title: /(\bvs?\.?\b|\bv\b|@|\bat\b|full match|completo|final\b|world cup|champions league|copa|euro 20|grand prix|derby|clasico|cl[aá]sico)/i,
		excludeTitle: /\b(games?|season|collection|pack|complete|episode|week|top\s*\d+|goals? of the|skills?|training|drills?|highlights?|sintesi|resumen|summary|varsity|high school|youth|middle school|junior|peewee|squirt|american football|nfl|college football|rugby|australian rules|gaelic|futsal|women's? cup highlights|bowl|incomplete|partial|clips?|movie|film|documentary|show|podcast|interview)\b|\b(?:6|8|9)[- ]?man\b|cricket|premier league 20\d\d[-/]\d\d|all games|all the|every game/i,
		excludeText: /\bnfl\b|super bowl|american football|college football|varsity|high school|rugby|australian rules|gaelic|\bcricket\b|\bicc\b|\bcwc\b|\bbasketball\b/i
	}
];

/* ------------------------------------------------------------------ fetching with an optional cache */

function cachePath(kind, key) {
	if (!CACHE) return '';
	const hash = createHash('sha1').update(key).digest('hex').slice(0, 20);
	return join(CACHE, `${kind}-${hash}.cache`);
}

async function getJson(url, timeout = 30000) {
	const answer = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
	if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
	return answer.json();
}

async function getText(url, timeout = 30000) {
	const answer = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
	if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
	return answer.text();
}

async function cachedJson(kind, key, load) {
	const file = cachePath(kind, key);
	if (file && existsSync(file)) {
		try {
			return JSON.parse(readFileSync(file, 'utf8'));
		} catch {}
	}
	const value = await load();
	if (file) {
		mkdirSync(CACHE, { recursive: true });
		writeFileSync(file, JSON.stringify(value));
	}
	return value;
}

async function cachedText(kind, key, load) {
	const file = cachePath(kind, key);
	if (file && existsSync(file)) {
		try {
			return readFileSync(file, 'utf8');
		} catch {}
	}
	const value = await load();
	if (file) {
		mkdirSync(CACHE, { recursive: true });
		writeFileSync(file, value);
	}
	return value;
}

/**
 * Internet Archive's sports video collections: Sports Videos (user uploads), Sports and Sporting
 * Television (recorded TV, without its wrestling subcollection which duplicates most of the
 * first) and VHS Sports. Together about 17,000 films; the search index stops at 10,000 rows a
 * query, so each is asked for on its own.
 */
const OUTSIDE = 'mediatype:movies AND NOT collection:sports AND NOT collection:sportstelevision AND NOT collection:vhssports';
const SEARCHES = [
	'collection:sports AND mediatype:movies',
	'collection:sportstelevision AND NOT collection:wrestlingtelevision AND mediatype:movies',
	'collection:vhssports AND mediatype:movies',
	// Full games and matches uploaded outside those three collections: they carry the words
	// on their own ("Full Game", "Full Match") or sit in the sports subjects.
	`${OUTSIDE} AND subject:("full game" OR "full match" OR "full games" OR "full matches")`,
	`${OUTSIDE} AND title:("full game" OR "full match" OR "full game replay" OR "full match replay")`,
	`${OUTSIDE} AND (title:("world series" OR "super bowl" OR "stanley cup") OR subject:"ice hockey" OR subject:"american football")`,
	`${OUTSIDE} AND subject:"baseball" AND (title:"world series" OR title:"playoff" OR title:"championship" OR title:"game" OR title:"vs")`,
	`${OUTSIDE} AND subject:"basketball" AND (subject:("full game" OR "full match") OR title:("full game" OR "full match" OR "nba finals" OR playoffs))`,
	`${OUTSIDE} AND subject:"tennis" AND (title:"full match" OR title:final OR title:semifinal OR title:wimbledon OR title:"us open")`,
	`${OUTSIDE} AND subject:"golf" AND (title:round OR title:final OR title:championship OR title:masters OR title:"open championship")`,
	`${OUTSIDE} AND subject:"boxing" AND (title:vs OR title:fight)`,
	`${OUTSIDE} AND subject:"cricket" AND (title:vs OR title:final OR title:test OR title:match)`
];

async function searchAll() {
	const found = new Map();
	for (const query of SEARCHES) {
		let page = 1;
		let total = Infinity;
		let got = 0;
		const before = found.size;
		while (got < total && page <= 12) {
			const url = new URL('https://archive.org/advancedsearch.php');
			url.searchParams.set('q', query);
			for (const field of ['identifier', 'title', 'date', 'year', 'subject', 'item_size', 'downloads', 'collection']) url.searchParams.append('fl[]', field);
			url.searchParams.set('sort[]', 'downloads desc');
			url.searchParams.set('rows', '1000');
			url.searchParams.set('page', String(page));
			url.searchParams.set('output', 'json');
			const data = await cachedJson('search', url.href, () => getJson(url, 45000));
			const docs = data?.response?.docs ?? [];
			total = Number(data?.response?.numFound ?? 0);
			for (const doc of docs) if (doc?.identifier && !found.has(doc.identifier)) found.set(doc.identifier, doc);
			got += docs.length;
			if (!docs.length) break;
			page++;
			await WAIT(120);
		}
		console.log(`  ${query}: ${got} of ${total} read, ${found.size - before} new`);
	}
	return [...found.values()];
}

/* ------------------------------------------------------------------ choosing candidates */

const textOf = (doc) => `${doc.title ?? ''} | ${Array.isArray(doc.subject) ? doc.subject.join(' | ') : doc.subject ?? ''} | ${doc.identifier ?? ''}`;

/**
 * The order groups claim an upload that would fit more than one: a sport's own subject or name
 * before the broad ones (the Olympics list football and basketball matches; a football match
 * uploaded with "tennis" among its subjects is still football).
 */
const GROUP_ORDER = ['wrestling', 'motorsport', 'football', 'soccer', 'baseball', 'basketball', 'hockey', 'tennis', 'golf', 'rugby', 'boxing', 'cricket', 'olympics'];

const GROUP_EXTRA = {
	wrestling: /\b(varsity|high school|prep wrestling|full game|hoosier sports nite|game of the week|gameday|saugus|westside|coaches? show|sports connection|lacrosse|softball|baseball|football|basketball|soccer|hockey|volleyball)\b/i,
	football: /\b(new life|edp445|super friends|ethiopian|timket|bikini bottom|mystery object|shameful|mess|controversy|sermon|church|christian|politics|trump|reaction|commentary|breakdown|documentary|movie|film|trailer|interview|podcast|show|episode)\b/i,
	baseball: /\b(transhuman|klay worlds?|klay_world|micro machines|strat-o-magic|home run derby|longplay|board game|card game)\b/i,
	hockey: /\b(varsity|boys|high school|school|midget|bantam|\bmite\b|pee ?wee|squirt|softball|baseball|longplay|nhl 2\d|hockeytown|anniversary|celebration|game that kills)\b/i,
	soccer: /\b(lingerie|flf|valencian pilota|pilota|retransmissions esportives|all goals|festejos|chex soccer|120 greatest world cup)\b|(?:\bvs?\.?\b.*){3}/i,
	rugby: /\b(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+matches\b|multiple matches|\bet al\b/i,
	motorsport: /\b(greatest finishes|greatest moments|racer'?s edge|inside view|espn video|explains|for kids|pinball|fantasy|documentary|history|story)\b/i,
	cricket: /\b(match fixers|match winners|documentary|film|story of)\b/i,
	boxing: /\b(sneak peak|sneak peek|psyop|mind control|movie|film)\b/i
};

function pickCandidates(docs) {
	const selected = new Map();
	const claimed = new Set();
	for (const group of GROUP_ORDER.map((key) => GROUPS.find((one) => one.key === key)).filter(Boolean)) {
		if (ONLY && !ONLY.has(group.key)) continue;
		const rows = docs.filter((doc) => {
			const title = String(doc.title ?? '');
			const identifier = String(doc.identifier ?? '');
			const text = textOf(doc);
			if (!identifier || !title.trim() || claimed.has(identifier)) return false;
			if (BAD_TITLE.test(title) || GROUP_EXTRA[group.key]?.test(title)) return false;
			if (group.skipCollections && (Array.isArray(doc.collection) ? doc.collection : [doc.collection]).some((one) => group.skipCollections.includes(one))) return false;
			if (group.key === 'wrestling') {
				const glance = `${title} | ${identifier}`;
				if (!group.text.test(glance) && !/\b(?:wrestling|puroresu|lucha libre)\b/i.test(text)) return false;
			} else if (group.key === 'olympics') {
				if (!/\bolympic(?:s| games| winter| summer)\b/i.test(`${title} | ${identifier}`) && !/\b(?:olympic games|winter olympics|summer olympics)\b/i.test(text)) return false;
			} else if (!group.text.test(text)) return false;
			const titled = group.titleFor ? group.titleFor(`${title} ${identifier}`) : `${title} ${identifier}`;
			if (!group.title.test(titled)) return false;
			if (group.excludeTitle?.test(`${title}${group.matchIdentifier ? ` ${identifier}` : ''}`)) return false;
			if (group.excludeText?.test(text)) return false;
			return true;
		}).sort((a, b) => (Number(b.downloads) || 0) - (Number(a.downloads) || 0) || String(a.identifier).localeCompare(String(b.identifier)));
		const take = rows.slice(0, group.limit);
		console.log(`  ${group.key}: ${rows.length} candidates (asking metadata for ${take.length})`);
		// Everything that fits this sport is claimed here, even past the limit: a football upload
		// left out by football's cap must not turn up under soccer because its title says football.
		for (const doc of rows) claimed.add(String(doc.identifier));
		for (const doc of take) if (!selected.has(doc.identifier)) selected.set(doc.identifier, { doc, group });
	}
	return selected;
}

/* ------------------------------------------------------------------ titles, dates, leagues */

function titleClean(value) {
	return clean(value)
		.replace(/\s+Uploaded\s*By\s+.*$/i, '')
		.replace(/\s+UploadedBy\w+/gi, '')
		.replace(/\s+Capped\s*By\s+.*$/i, '')
		.replace(/\s+CappedBy\w+/gi, '')
		.replace(/\s*-?\s*FORMULAREPLAYS\s*$/i, '')
		.replace(/\s+formulareplays\s*$/i, '')
		.replace(/^[\s\-_]+|[\s\-_]+$/g, '');
}

/** "2022bahraingprace" reads better as "2022 Bahrain GP Race"; other titles are left alone. */
function formulaTitle(identifier, rawTitle, isHls) {
	const text = titleClean(rawTitle);
	if (!isHls && !/formulareplay/i.test(String(rawTitle ?? '')) && !/^formula/i.test(String(rawTitle ?? ''))) return text;
	const slug = identifier.replace(/-formulareplays?$/i, '').replace(/^https?archiveorgdetails/i, '');
	const m = /^((?:19|20)\d{2})([a-z]+?)(?:f1)?(?:gp)?(race|qualifying|sprint|practice\d?|fp\d+|preseason\w*)$/i.exec(slug);
	if (!m) return text;
	const place = m[2].replace(/^([a-z]+?)(grandprix)?$/i, '$1').replace(/^./, (c) => c.toUpperCase());
	const what = /race/i.test(m[3]) ? 'Grand Prix Race' : m[3].replace(/^./, (c) => c.toUpperCase());
	return `${m[1]} ${place} ${what}`;
}

function monthNumber(name) {
	const names = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
	const lower = name.toLowerCase();
	const found = names.findIndex((one) => one.startsWith(lower.slice(0, 3)));
	return found >= 0 ? found + 1 : 0;
}

const validYmd = (y, m, d) => {
	if (!(y >= 1900 && y <= new Date().getFullYear() + 1 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
	const date = new Date(Date.UTC(y, m - 1, d));
	return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};
const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;


/** The day an upload's title names (day-first dates in most of the collection's wrestling uploads). */
/** Extract the first valid YYYY-MM-DD found in a title or file name (for an upload reference). */
function dateInText(value) {
	const text = String(value ?? '');
	for (const m of text.matchAll(/(?:^|[^\d])((?:19|20)\d{2})[-/._](\d{1,2})[-/._](\d{1,2})(?=$|[^\d])/g)) {
		if (validYmd(+m[1], +m[2], +m[3])) return m[1] + '-' + String(+m[2]).padStart(2, '0') + '-' + String(+m[3]).padStart(2, '0');
	}
	for (const m of text.matchAll(/(?:^|[^\d])((?:19|20)\d{2})(\d{2})(\d{2})(?=$|[^\d])/g)) {
		if (validYmd(+m[1], +m[2], +m[3])) return m[1] + '-' + m[2] + '-' + m[3];
	}
	return '';
}

/** Reference moment for choosing between US and day-first numeric dates: upload meta or file timestamp. */
function referenceAt(metaDate, identifier, fileName) {
	const meta = /^((?:19|20)\d{2})-(\d{2})-(\d{2})/.exec(String(metaDate ?? ''));
	if (meta && validYmd(+meta[1], +meta[2], +meta[3])) return Date.UTC(+meta[1], +meta[2] - 1, +meta[3]);
	for (const text of [identifier, fileName]) {
		const found = dateInText(text);
		if (found) return Date.parse(found + 'T00:00:00Z');
	}
	return NaN;
}

/**
 * The day a title (or a file name as fallback) names. Year-first dates and month names first; a
 * numeric M/D/Y or D/M/Y date is chosen by the reference upload date when it is ambiguous (an
 * unmarked ambiguous date stays only a year rather than guessing wrong).
 */
function dateFromText(value, reference = NaN) {
	const text = String(value ?? '');
	// A full year-first date (also the date at the front of a timestamp like 2025-02-09-18-30-00).
	for (const m of text.matchAll(/(?:^|[^\d])((?:19|20)\d{2})[-/._](\d{1,2})[-/._](\d{1,2})(?=$|[^\d])/g)) {
		if (validYmd(+m[1], +m[2], +m[3])) return ymd(+m[1], +m[2], +m[3]);
	}
	for (const [re, monthAt, dayAt, yearAt] of [
		[/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d{2})/gi, 1, 2, 3],
		[/(?:^|\D)(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+((?:19|20)\d{2})(?:\D|$)/gi, 2, 1, 3]
	]) {
		for (const m of text.matchAll(re)) {
			const month = monthNumber(m[monthAt]);
			if (validYmd(+m[yearAt], month, +m[dayAt])) return ymd(+m[yearAt], month, +m[dayAt]);
		}
	}
	const numeric = [...text.matchAll(/(?:^|[^\d])(\d{1,2})[-._/](\d{1,2})[-._/]((?:19|20)?\d{2})(?=$|[^\d])/g)]
		.map((one) => {
			const raw = one[3];
			const y = raw.length === 2 ? (Number(raw) >= 30 ? 1900 + Number(raw) : 2000 + Number(raw)) : Number(raw);
			return { a: +one[1], b: +one[2], y };
		});
	const options = [];
	for (const one of numeric) {
		const dm = validYmd(one.y, one.b, one.a) ? ymd(one.y, one.b, one.a) : '';
		const md = validYmd(one.y, one.a, one.b) ? ymd(one.y, one.a, one.b) : '';
		if (dm) options.push(dm);
		if (md && md !== dm) options.push(md);
	}
	if (!options.length) return '';
	if (options.length === 1) return options[0];
	if (Number.isFinite(reference)) {
		return options.sort((x, y) => Math.abs(Date.parse(x) - reference) - Math.abs(Date.parse(y) - reference))[0];
	}
	return '';
}

function yearOf(...values) {
	for (const value of values) {
		const hit = /(?<!\d)((?:19|20)\d{2})(?!\d)/.exec(String(value ?? ''));
		if (hit) return hit[1];
	}
	return '';
}

function leagueOf(group, text) {
	const t = text;
	if (group.key === 'golf') return 'Golf';
	if (group.key === 'olympics') return 'Olympics';
	if (group.key === 'wrestling') {
		const promos = [
			['AEW', /\baew\b|all elite wrestling/i],
			['NJPW', /\bnjpw\b|new japan pro/i],
			['Stardom', /\bstardom\b|world wonder ring/i],
			['Impact Wrestling', /\bimpact wrestling\b|\bimpact\b/i],
			['ROH', /\broh\b|ring of honor/i],
			['Pro Wrestling NOAH', /\bnoah\b/i],
			['AJPW', /\bajpw\b|all japan pro/i],
			['NWA', /\bnwa\b|national wrestling alliance/i],
			['TJPW', /\btjpw\b|tokyo joshi/i],
			['MLW', /\bmlw\b|major league wrestling/i],
			['ZERO1', /\bzero-?1\b/i],
			['OZ Academy', /oz academy/i],
			['Dragon Gate', /dragon gate/i],
			['BJW', /\bbjw\b|big japan/i],
			['DDT', /\bddt\b/i],
			['GCW', /\bgcw\b|game changer wrestling/i],
			['Progress Wrestling', /progress wrestling/i],
			['RevPro', /\brevpro\b/i],
			['wXw', /\bwxw\b|westside/i],
			['ICW', /\bicw\b|insane championship/i],
			['WWE', /\bwwe\b|\bwwf\b/i],
			['WCW', /\bwcw\b/i],
			['TNA', /\btna\b/i]
		];
		for (const [name, re] of promos) if (re.test(t)) return name;
		return 'Wrestling';
	}
	if (group.key === 'boxing') return 'Boxing';
	if (group.key === 'cricket') {
		if (/t20/i.test(t) && /world cup/i.test(t)) return 'ICC T20 World Cup';
		const year = /\b(20\d{2}|19\d{2})\b/.exec(t)?.[1];
		if (/world cup|\bcwc\b|\bicc\b/i.test(t)) return year ? `ICC Cricket World Cup ${year}` : 'ICC Cricket World Cup';
		return 'Cricket';
	}
	if (group.key === 'soccer') {
		if (/world cup|\bcopa do mundo\b|\bmundial\b|\bwc[- ]?\d{2}\b/i.test(t)) return /women/i.test(t) ? "Women's World Cup" : 'FIFA World Cup';
		if (/europa conference/i.test(t)) return 'UEFA Conference League';
		if (/champions[, ]+league|\bucl\b/i.test(t)) return "UEFA Champions League";
		if (/europa league/i.test(t)) return 'UEFA Europa League';
		if (/nations league/i.test(t)) return 'UEFA Nations League';
		const euro = /\b(?:uefa\s+)?euro\s*(20\d\d)\b/i.exec(t);
		if (euro) return `UEFA Euro ${euro[1]}`;
		if (/copa america|copa am[eé]rica/i.test(t)) return 'Copa América';
		if (/premier league|\bepl\b/i.test(t)) return 'Premier League';
		if (/la ?liga/i.test(t)) return 'La Liga';
		if (/serie a/i.test(t)) return 'Serie A';
		if (/bundesliga/i.test(t)) return 'Bundesliga';
		if (/ligue 1/i.test(t)) return 'Ligue 1';
		if (/copa de europa|european cup/i.test(t)) return 'European Cup';
		if (/eredivisie/i.test(t)) return 'Eredivisie';
		if (/copa libertadores|libertadores/i.test(t)) return 'Copa Libertadores';
		if (/\bmls\b/i.test(t)) return 'MLS';
		if (/liga mx/i.test(t)) return 'Liga MX';
		if (/\b(?:concacaf|gold cup)\b/i.test(t)) return 'CONCACAF';
		if (/\b(?:afc asian cup|afc champions league|afc cup|asian cup)\b/i.test(t)) return 'AFC';
		if (/\bcaf\b|africa cup|afcon/i.test(t)) return 'CAF';
		return 'Football';
	}
	if (group.key === 'motorsport') {
		if (/formula e/i.test(t)) return 'Formula E';
		if (/\bf1\b|formula 1|formulareplay/i.test(t)) return 'Formula 1';
		if (/motogp/i.test(t)) return 'MotoGP';
		if (/moto2/i.test(t)) return 'Moto2';
		if (/moto3/i.test(t)) return 'Moto3';
		if (/indycar/i.test(t)) return 'IndyCar';
		if (/supercars/i.test(t)) return 'Supercars';
		if (/le mans|\bwec\b/i.test(t)) return 'Le Mans';
		if (/nascar/i.test(t)) return 'NASCAR';
		if (/imsa|daytona|\buscc\b/i.test(t)) return 'IMSA';
		if (/btcc/i.test(t)) return 'BTCC';
		if (/dtm/i.test(t)) return 'DTM';
		if (/superbike/i.test(t)) return 'Superbike';
		if (/motocross|supercross/i.test(t)) return 'Motocross';
		if (/rally|\bwrc\b/i.test(t)) return 'Rally';
		return 'Motorsport';
	}
	if (group.key === 'football') {
		if (/\bsuper bowl\b/i.test(t)) return 'Super Bowl';
		if (/\bcfl\b/i.test(t)) return 'CFL';
		if (/\b(?:arena league|nal)\b/i.test(t)) return 'Arena Football';
		if (/college|ncaa|\bbowl\b/i.test(t)) return 'College Football';
		return 'NFL';
	}
	if (group.key === 'basketball') return /\bnba\b/i.test(t) ? 'NBA' : /wnba/i.test(t) ? 'WNBA' : /euroleague/i.test(t) ? 'EuroLeague' : 'Basketball';
	if (group.key === 'baseball') return /\bmlb\b/i.test(t) ? 'MLB' : /\bnpb\b/i.test(t) ? 'NPB' : 'Baseball';
	if (group.key === 'hockey') return /\bnhl\b/i.test(t) ? 'NHL' : 'Hockey';
	if (group.key === 'rugby') return 'Rugby';
	if (group.key === 'tennis') return 'Tennis';
	return 'Sports';
}

/* ------------------------------------------------------------------ Formula Replays (HLS races) */

const PLACE_NAMES = {
	abudhabi: 'Abu Dhabi', saudiarabia: 'Saudi Arabia', emiliaromagna: 'Emilia Romagna', bahrain: 'Bahrain',
	australia: 'Australia', australian: 'Australia', austria: 'Austria', azerbaijan: 'Azerbaijan', brazil: 'Brazil',
	brazilian: 'Brazil', canada: 'Canada', france: 'France', germany: 'Germany', hungary: 'Hungary', italy: 'Italy',
	japan: 'Japan', mexico: 'Mexico', miami: 'Miami', monaco: 'Monaco', netherlands: 'Netherlands', qatar: 'Qatar',
	singapore: 'Singapore', spain: 'Spain', styria: 'Styria', turkey: 'Turkey', unitedstates: 'United States',
	usa: 'United States', vegas: 'Las Vegas', britain: 'Britain', silverstone: 'Silverstone', belgium: 'Belgium',
	portugal: 'Portugal', russia: 'Russia', vietnam: 'Vietnam', china: 'China', malaysia: 'Malaysia', korea: 'Korea',
	india: 'India', europe: 'Europe', sanmarino: 'San Marino', switzerland: 'Switzerland', sweden: 'Sweden', denmark: 'Denmark'
};

/**
 * A Formula Replays upload (one event per item: race, qualifying, practice, sprint): its year,
 * place, and whether it is a race (only those are kept). Identifiers look like
 * "2022japanraceformulareplays", "2023bahrainf1race-formulareplays_202303",
 * "racemexico2022_202211", "2022japanracedutchaudio-formulareplays".
 */
function formulaInfo(identifier, rawTitle, subject) {
	const glance = `${identifier} ${rawTitle} ${subject}`;
	if (!/formulareplay/i.test(glance) && !(/\bF1\b/i.test(subject) && /(race|grand ?prix|gp)/i.test(identifier))) return null;
	const lower = `${identifier} ${rawTitle}`.toLowerCase();
	const race = !/(?:practice|qualifying|qualy|\bfp\s*-?\d|fp\d|sprint|shootout|testing|preseason|in30|formula\s*[23]|f2feature|f2sprint|f2race|f3|highlights?)/i.test(lower);
	let compact = identifier.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/20\d{4}$/, '');
	const yearMatch = /(?:19|20)\d{2}/.exec(compact);
	const year = yearMatch ? yearMatch[0] : '';
	let rest = compact
		.replace(/(?:19|20)\d{2}/g, '')
		.replace(/formulareplays?/g, '')
		.replace(/dutchaudio|frenchaudio|spanishaudio|germanfeed|german|english|portugueseaudio|italianaudio|feed|multi|grandprix|gp|formula1|f1|formula|feature|sprint|shootout|qualifying|practice|testing|preseason|in30|race/g, '')
		.replace(/^20\d{4}$|20\d{4}$/g, '');
	// (A trailing upload date like _202303 can leave digits behind.)
	rest = rest.replace(/^[^a-z]+|[^a-z]+$/g, '');
	// Uploader suffixes (-i, -feed, "Saudiarabian"): fold to the known place when one fits.
	const known = Object.keys(PLACE_NAMES)
		.filter((key) => rest === key || (rest.startsWith(key) && rest.length - key.length <= 2))
		.sort((a, b) => b.length - a.length)[0];
	if (known) rest = known;
	const placeName = PLACE_NAMES[rest] || (rest ? rest.replace(/^./, (c) => c.toUpperCase()) : '');
	const title = race && year && rest ? `${year} ${placeName} Grand Prix Race` : titleClean(rawTitle);
	return { race, year, place: rest, title, key: `${year}|${rest}` };
}

/* ------------------------------------------------------------------ files */

function formatRank(file) {
	const name = String(file.name ?? '');
	const format = String(file.format ?? '');
	const source = String(file.source ?? '');
	if (/\.ia\.mp4$/i.test(name) || /h\.264\s+ia/i.test(format)) return 5;
	if (/h\.264/i.test(format)) return 4;
	if (/512\s*kb/i.test(format)) return 2;
	if (/mpeg4/i.test(format)) return source === 'original' ? 3 : 2;
	return 1;
}

const archiveFileUrl = (id, name) => `https://archive.org/download/${encodeURIComponent(id)}/${String(name).split('/').map(encodeURIComponent).join('/')}`;

const english = (name) => /\b(?:bbc|english|world feed|bt sport|fox|espn|sky sport|cbs|nbc)\b/i.test(name) ? 1 : 0;

/** A file name without its folder, extension and Archive derivative mark ("*.ia.mp4"). */
function fileBase(name) {
	return String(name).split('/').pop().replace(/\.ia\.mp4$/i, '').replace(/\.mp4$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Words in a file name that name a broadcaster, a format or a language, not the event itself. */
const NAME_NOISE = new Set([
	'full', 'replay', 'highlights', 'hd', 'fhd', 'uhd', 'sd', '4k', '1080p', '720p', '480p', '540p', '576p', '2160p',
	'h264', 'h265', 'x264', 'x265', 'hevc', 'avc', 'aac', 'mp4', 'mkv', 'web', 'webrip', 'hdtv', 'pdtv', 'dvd', 'dvdrip', 'rip',
	'raw', 'ia', 'copy', 'proper', 'repack', 'internal', 'convert', 'video', 'online', 'com', 'prores', 'x',
	'bbc', 'bbc1', 'bbc2', 'itv', 'itv1', 'itv4', 'sky', 'sport', 'sports', 'bt', 'espn', 'fox', 'cbs', 'nbc', 'abc', 'tnt', 'tbs',
	'astro', 'astrouhd', 'spark', 'stan', 'dazn', 'bein', 'canal', 'plus', 'tf1', 'zdf', 'ard', 'orf', 'srf', 'rsi', 'tv',
	'network', 'feed', 'international', 'english', 'french', 'spanish', 'german', 'italian', 'portuguese', 'arabic',
	'dutch', 'polish', 'russian', 'swedish', 'nordic', 'the', 'of', 'and', 'at', 'vs', 'v', 'a', 'in', 'on', 'by', 'with', 'from',
	'fancode', 'upload', 'uploaded', 'ffmpeg', 'record', 'recording', 'stream', 'streaming', 'capture', 'captured', 'download', 'downloaded',
	'source', 'fullmatch', 'fullmatches', 'file', 'converted', 'encoded', 'encode'
]);

/** The words that tell one event's file from another's ("1996 NBA Finals Game 1" -> finals, nba, 1996, game, 1). */
function eventTokens(name) {
	const base = fileBase(name).toLowerCase().replace(/^\s*\d{1,2}[.\s_-]+(?=[a-z])/i, '');
	return new Set(base.replace(/[^a-z0-9]+/g, ' ').split(' ').filter((one) => one && !NAME_NOISE.has(one)));
}

/** One game's alternate broadcasts name the same event; two games of a series name different ones. */
function sameEvent(a, b) {
	if (!a.size || !b.size) return false;
	const [small, large] = a.size <= b.size ? [a, b] : [b, a];
	for (const one of small) if (!large.has(one)) return false;
	return true;
}

/** What is left of a file name once a 1/2 part number and part words are taken off. */
function partStem(name) {
	return fileBase(name).toLowerCase()
		.replace(/\b(?:part|parte|pt|disc|cd)[\s_.-]*[1-9]\b/g, ' ')
		.replace(/(^|[\s_.-])[12](?=$|[\s_.-])/g, ' ')
		.replace(/([a-z])[12](?=$|[\s_.-])/g, '$1')
		.replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Whether another video in the item has the same part stem (a different file, not its Archive .ia copy). */
function stemsHaveSibling(allMp4, name, stem) {
	const mine = fileBase(name).toLowerCase();
	return allMp4.some((file) => fileBase(file.name).toLowerCase() !== mine && partStem(file.name) === stem);
}

/** Durations (minutes) below which a numbered sibling looks like a half or part, not a full event. */
const PART_CEILING = { soccer: 100, basketball: 80, hockey: 80, rugby: 80, football: 110 };

/** A file name without its leading chapter number and hour marks (IMSA/USCC multi-hour files). */
function leadStem(name) {
	return fileBase(name).toLowerCase()
		.replace(/^\s*\d{1,3}[.\s_-]+/, '')
		.replace(/\b\d{1,2}h\b/g, ' ')
		.replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Rest names of numbered runs (01. X, 02. X, ... 10. X) that are one recording cut into files. */
function partRuns(files) {
	const seen = new Map();
	for (const file of files) {
		const name = String(file.name ?? '');
		if (!/\.mp4$/i.test(name)) continue;
		const base = fileBase(name).toLowerCase();
		const lead = /^\s*\d{1,3}[.\s_-]+/.exec(base);
		if (!lead) continue;
		const rest = leadStem(name);
		if (!/[a-z]{2}/.test(rest)) continue;
		if (!seen.has(rest)) seen.set(rest, new Set());
		seen.get(rest).add(lead[0].replace(/\D/g, ''));
	}
	return new Set([...seen].filter(([, numbers]) => numbers.size >= 2).map(([rest]) => rest));
}
/** A multi-game upload names its events in its file names; a random camera name isn't a title. */
function eventLabel(name) {
	const base = fileBase(name);
	const words = base.match(/[A-Za-z]{2,}/g) ?? [];
	if (words.length < 2 || /^[a-z0-9]{1,12}$/i.test(base)) return '';
	return titleClean(base).slice(0, 120);
}

/** A multi-event upload's own title is the card when the file name only says a colour or a score. */
function labelFitsTitle(title, label) {
	const words = (text) => new Set(String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1 && !/^(?:the|of|and|game|games|full|match|replay|video)$/.test(w)));
	const have = words(label);
	const want = [...words(title)];
	if (!want.length) return true;
	return want.filter((w) => have.has(w)).length / want.length >= 0.6;
}

/** Every complete event an upload holds: one, or each game of a multi-game tape. */
function pickMp4s(group, files, stats, rawTitle = '') {
	const allMp4 = files.filter((file) => /\.mp4$/i.test(String(file.name ?? '')));
	const bases = [...new Set(allMp4.map((file) => fileBase(file.name).toLowerCase()))];
	const spelledParts = bases.filter((base) => PART_WORD.test(base)).length >= 2;
	const runs = partRuns(files);
	const ceiling = PART_CEILING[group.key];
	const candidates = [];
	for (const file of files) {
		const name = String(file.name ?? '');
		if (!/\.mp4$/i.test(name)) continue;
		if (BAD_FILE.test(name) || BAD_FILE_TEXT.test(name) || SEGMENT_ONLY.test(name)) continue;
		if (spelledParts && PART_WORD.test(fileBase(name))) continue;
		if (runs.has(leadStem(name))) continue;
		if (group.key === 'motorsport') {
			const advertised = /(?:^|\D)(\d{1,2})\s*(?:hours?|h)\b/i.exec(rawTitle)?.[1] ?? (/\brolex\s+24\b/i.test(rawTitle) ? '24' : undefined);
			const markers = [...fileBase(name).matchAll(/(?:^|\D)(\d{1,2})h(?=$|\D)/gi)].map((m) => m[1].replace(/^0+/, ''));
			if (advertised && markers.length && markers.some((m) => m !== advertised.replace(/^0+/, ''))) continue;
		}
		if (ceiling && (Number(file.length) || 0) / 60 <= ceiling) {
			const stem = partStem(name);
			if (stem.length >= 4 && stemsHaveSibling(allMp4, name, stem)) continue;
		}
		if (!/mp4|h\.264|mpeg4/i.test(String(file.format ?? ''))) continue;
		const seconds = Number(file.length) || 0;
		const bytes = Number(file.size) || 0;
		const mins = seconds / 60;
		if (mins < group.threshold) continue;
		if (bytes < 5e6 || bytes > 9e9) continue;
		candidates.push({ ...file, name, bytes, seconds, mins, rank: formatRank(file) });
	}
	if (!candidates.length) return [];
	// Archive keeps the original and its own H.264 copy of a file ("X.mp4" and "X.ia.mp4"):
	// those are one video.
	const better = (a, b) => b.rank - a.rank || english(b.name) - english(a.name) || b.mins - a.mins || b.bytes - a.bytes || a.name.localeCompare(b.name);
	const byBase = new Map();
	for (const one of candidates) {
		const key = fileBase(one.name).toLowerCase();
		const old = byBase.get(key);
		if (!old || better(one, old) < 0) byBase.set(key, one);
	}
	const distinct = [...byBase.values()];
	// Two broadcasters' full coverage of one game (the same event words, different channel and
	// padding) is one event; "Game 1" and "Game 2", or different matchups, are separate events.
	const parent = distinct.map((_, i) => i);
	const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
	const tokens = distinct.map((one) => eventTokens(one.name));
	for (let i = 0; i < distinct.length; i++) {
		for (let j = i + 1; j < distinct.length; j++) {
			if (sameEvent(tokens[i], tokens[j])) parent[find(j)] = find(i);
		}
	}
	const clusters = new Map();
	for (let i = 0; i < distinct.length; i++) {
		const root = find(i);
		if (!clusters.has(root)) clusters.set(root, []);
		clusters.get(root).push(distinct[i]);
	}
	if (clusters.size > 1) stats.multiEvent = (stats.multiEvent || 0) + 1;
	// File names that say nothing ("uga2", "1_20896555_67329198") can't tell two events apart: one card.
	const named = new Map();
	for (const cluster of clusters.values()) {
		const file = cluster.sort(better)[0];
		const label = eventLabel(file.name);
		const old = named.get(label.toLowerCase());
		if (!old || better(file, old.file) < 0) named.set(label.toLowerCase(), { file, label });
	}
	return [...named.values()];
}

/** An HLS upload's playlist length, or null when it isn't a complete, unencrypted event. */
async function probeHls(group, id, name, stats) {
	// Sessions that aren't a race (practice, qualifying, sprints), alternate-language copies and
	// short recaps are skipped before even fetching the playlist.
	const glance = `${id} ${name}`.toLowerCase();
	if (/practice|qualifying|qualy|fp\s*-?\d|fp\d|sprint|shootout|testing|preseason|in30|f2feature|f2sprint|f2race|f3|dutchaudio|frenchaudio|spanishaudio|germanfeed|german|portugueseaudio|italianaudio|highlights?|onboard|livetiming/.test(glance)) {
		stats.hlsSkipped = (stats.hlsSkipped || 0) + 1;
		return null;
	}
	let text;
	const url = archiveFileUrl(id, name);
	try {
		text = await cachedText('hls', url, () => getText(url, 25000));
	} catch {
		stats.hlsError = (stats.hlsError || 0) + 1;
		return null;
	}
	// A master playlist: follow its first variant.
	if (!/#EXTINF:/.test(text) && /#EXT-X-STREAM-INF/.test(text)) {
		const variant = text.split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('#'));
		if (!variant) return null;
		const next = new URL(variant, url).href;
		try {
			text = await cachedText('hls', next, () => getText(next, 25000));
		} catch {
			return null;
		}
	}
	if (!/^\s*#EXTM3U/.test(text) || !/#EXTINF:/.test(text)) return null;
	if (/#EXT-X-KEY:(?![^\n]*METHOD=NONE)/.test(text)) return null;
	if (!/#EXT-X-ENDLIST|#EXT-X-PLAYLIST-TYPE:VOD/.test(text)) return null;
	let seconds = 0;
	let pieces = 0;
	for (const m of text.matchAll(/#EXTINF:([\d.]+)/g)) {
		seconds += Number(m[1]) || 0;
		pieces++;
	}
	if (seconds / 60 < group.threshold) return null;
	if (seconds > 10 * 3600 || pieces > 8000 || pieces < 10) return null;
	return { name, label: group.label, seconds: Math.round(seconds) };
}

async function pickFiles(group, id, files, stats, rawTitle = '') {
	const mp4s = pickMp4s(group, files, stats, rawTitle);
	if (mp4s.length) return mp4s.map(({ file, label }) => ({ name: file.name, label: group.label, seconds: Math.round(file.seconds), eventLabel: label }));
	const playlists = files
		.filter((file) => /\.m3u8$/i.test(String(file.name ?? '')) && !HLS_ONLY_NAME.test(String(file.name ?? '')) && !BAD_FILE_TEXT.test(String(file.name ?? '')) && !/(?:^|[\s_/.-])(?:audio|low|mobile)(?:$|[\s_.-])/i.test(String(file.name ?? '')))
		.slice(0, 4);
	let best = null;
	for (const playlist of playlists) {
		const found = await probeHls(group, id, String(playlist.name), stats);
		if (found && (!best || found.seconds > best.seconds)) best = found;
	}
	return best ? [{ ...best, eventLabel: '' }] : [];
}

/* ------------------------------------------------------------------ main */

const docs = await searchAll();
console.log(`Read ${docs.length} items from Internet Archive's sports collections and searches`);
const candidates = pickCandidates(docs);
console.log(`Asking metadata for ${candidates.size} likely full events...`);
const entries = [...candidates.entries()];
let next = 0;
let done = 0;
let failed = 0;
const rows = [];
const stats = { noVideo: 0, multiEvent: 0, hlsError: 0, bySport: {} };
const seenIds = new Set();
async function worker() {
	while (next < entries.length) {
		const [identifier, { doc, group }] = entries[next++];
		try {
			const meta = await cachedJson('meta', identifier, () => getJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, 35000));
			const files = Array.isArray(meta?.files) ? meta.files : [];
			const rawTitle = clean(meta?.metadata?.title ?? doc.title);
			const rawSubject = Array.isArray(meta?.metadata?.subject) ? meta.metadata.subject.join(' | ') : meta?.metadata?.subject ?? (Array.isArray(doc.subject) ? doc.subject.join(' | ') : doc.subject ?? '');
			const chosenFiles = await pickFiles(group, identifier, files, stats, rawTitle);
			if (!chosenFiles.length) {
				stats.noVideo++;
			} else {
				const formula = group.key === 'motorsport' ? formulaInfo(identifier, rawTitle, rawSubject) : null;
				if (BAD_TITLE.test(rawTitle) || DOCS.test(`${rawTitle} | ${chosenFiles.map((one) => one.name).join(' | ')}`) || (formula && !formula.race)) {
					stats.noVideo += chosenFiles.length;
				} else {
					const rawDate = clean(meta?.metadata?.date ?? meta?.metadata?.year ?? doc.date ?? doc.year);
					const exactMeta = /^((?:19|20)\d{2})-(\d{2})-(\d{2})/.exec(rawDate);
					const metaDay = exactMeta && validYmd(+exactMeta[1], +exactMeta[2], +exactMeta[3]) ? `${exactMeta[1]}-${exactMeta[2]}-${exactMeta[3]}` : '';
					// A tape with several games gives each game its own card (in a fixed order, so an
					// address kept in Continue Watching still names the same game).
					const multi = chosenFiles.length > 1;
					const ordered = [...chosenFiles].sort((a, b) => a.name.localeCompare(b.name));
					for (let index = 0; index < ordered.length; index++) {
						const chosen = ordered[index];
						// A game's own file name can give it away even when the tape's title is generic
						// (a Madden game inside a tape of college football uploads).
						if (chosen.eventLabel && (BAD_TITLE.test(chosen.eventLabel) || GROUP_EXTRA[group.key]?.test(chosen.eventLabel) || DOCS.test(chosen.eventLabel) || group.excludeTitle?.test(`${chosen.eventLabel} ${chosen.name}`) || group.excludeText?.test(`${rawTitle} | ${rawSubject} | ${chosen.eventLabel} | ${chosen.name}`))) continue;
						const isHls = /\.m3u8$/i.test(chosen.name);
						const baseTitle = formula?.title || (group.key === 'motorsport' ? formulaTitle(identifier, rawTitle, isHls) : titleClean(rawTitle) || rawTitle);
						let title = baseTitle;
						if (multi && chosen.eventLabel && !formula?.race) {
							title = labelFitsTitle(baseTitle, chosen.eventLabel) ? chosen.eventLabel : `${baseTitle} — ${chosen.eventLabel}`;
						}
						const fullTitle = clean(title);
						if (fullTitle.replace(/[^\p{L}\p{N}]/gu, '').length < 2) continue;
						title = fullTitle.slice(0, 180);
						const allText = `${rawTitle} | ${rawSubject} | ${chosen.name}`;
						const refAt = referenceAt(rawDate, identifier, chosen.name);
						let date = dateFromText(fullTitle, refAt);
						let dateFromFile = false;
						if (!date && group.key === 'motorsport') {
							date = dateFromText(identifier, refAt);
							dateFromFile = Boolean(date);
						}
						if (!date) {
							date = dateFromText(chosen.name, refAt);
							dateFromFile = Boolean(date);
						}
						const titledYear = yearOf(fullTitle, chosen.name);
						let dateFromMeta = false;
						if (!date) {
							date = metaDay;
							dateFromMeta = Boolean(metaDay);
						}
						// An upload's/file's own date is often when it was put online (2026 for a 1994 Super Bowl):
						// a title naming another year keeps its year, not the upload day.
						if ((dateFromMeta || dateFromFile) && titledYear && titledYear !== date.slice(0, 4)) date = '';
						const year = formula?.year || titledYear || yearOf(meta?.metadata?.year, date, rawDate, title, rawSubject, identifier);
						const about = !date && year ? year : '';
						const league = leagueOf(group, `${allText} ${formula ? 'formula 1' : ''}`);
						rows.push({
							id: multi ? `archive:${identifier}:${createHash('sha1').update(fileBase(chosen.name).toLowerCase()).digest('hex').slice(0, 8)}` : `archive:${identifier}`,
							sport: group.sport,
							league,
							title,
							date,
							...(about ? { about } : {}),
							poster: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
							page: `https://archive.org/details/${identifier}`,
							archive: {
								id: identifier,
								files: [{ name: chosen.name, label: chosen.label, seconds: chosen.seconds }]
							},
							_source: { group: group.key, hls: isHls, formulaKey: formula?.race ? formula.key : '' }
						});
						stats.bySport[group.key] = (stats.bySport[group.key] || 0) + 1;
						seenIds.add(identifier);
					}
				}
			}
		} catch {
			failed++;
		}
		done++;
		if (done % 150 === 0) console.log(`  ${done}/${entries.length} checked, ${rows.length} kept (${JSON.stringify(stats.bySport)})`);
	}
}
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`Checked ${entries.length}: ${rows.length} events, ${stats.noVideo} without a complete video, ${stats.multiEvent} multi-game uploads, ${stats.hlsError} HLS errors, ${failed} metadata failures`);

// One card for the same upload title/date: most complete file wins (the collection has duplicate uploads).
const unique = [];
const byNormTitle = new Map();
const seenFiles = new Set();
const rankSize = (row) => Number(row.archive.files[0].seconds) || 0;
const normTitle = (value) => String(value ?? '').toLowerCase()
	.replace(/&#?\w+;/g, ' ')
	.replace(/['\u2019]/g, '')
	.replace(/&/g, ' and ')
	.replace(/\bversus\b/g, 'vs')
	.replace(/\b(?:full\s+(?:game|match|fight|event|show)|complete|replay|nfl|nba|mlb|nhl)\b/g, ' ')
	.replace(/[^a-z0-9]+/g, '');
const byTie = (a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const hasDate = (row) => (row.date ? 1 : 0);
for (const row of rows.sort((a, b) => rankSize(b) - rankSize(a) || hasDate(b) - hasDate(a) || byTie(a.archive.id, b.archive.id) || byTie(a.archive.files[0].name, b.archive.files[0].name))) {
	// The same file uploaded twice under different item names is one event.
	const fileBaseName = fileBase(row.archive.files[0].name).toLowerCase();
	const fileKey = fileBaseName.length >= 3 ? `${fileBaseName}|${row.archive.files[0].seconds}` : '';
	if (fileKey && seenFiles.has(fileKey)) continue;
	// Formula Replays uploads the same race more than once (a second feed, another commentary
	// track): one card by its year and place. Everything else by title and day.
	if (row._source?.formulaKey) {
		if (unique.some((kept) => kept._source?.formulaKey === row._source?.formulaKey)) continue;
	} else {
		const normKey = `${normTitle(row.title)}|${row.sport}`;
		const sameTitle = byNormTitle.get(normKey) ?? [];
		const day = row.date || row.about || '';
		// Same normalized title counts as the same event when the day matches (old rule) OR the
		// duration matches (duplicate uploads whose dates differ or are missing). Distinct rematches
		// differ in both day and length and stay separate cards.
		if (sameTitle.some((kept) => (kept.date || kept.about || '') === day || Math.round(rankSize(kept)) === Math.round(rankSize(row)))) continue;
		sameTitle.push(row);
		byNormTitle.set(normKey, sameTitle);
	}
	unique.push(row);
	if (fileKey) seenFiles.add(fileKey);
}
const list = [...unique]
	.map(({ _source, ...row }) => row)
	.sort((a, b) => (b.date || b.about || '').localeCompare(a.date || a.about || '') || a.title.localeCompare(b.title));
if (!ONLY) writeFileSync(OUT, JSON.stringify(list) + '\n');
const counts = {};
for (const row of list) counts[row.sport] = (counts[row.sport] || 0) + 1;
console.log(`Wrote ${list.length} Internet Archive sports replays to ${ONLY ? '(not written: --only)' : OUT} (${JSON.stringify(counts)})`);
for (const sport of Object.keys(counts)) {
	console.log(sport, list.filter((row) => row.sport === sport).slice(0, 6).map((row) => `${row.title} (${row.date || row.about})`).join(' | '));
}
