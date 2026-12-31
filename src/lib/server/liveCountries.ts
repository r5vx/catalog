/**
 * Where Live TV's channels and leagues are from, by their names: "Sky Sport 1 NZ", "Sky Sports Main
 * Event", "Greece - Super League". The Channels list is filtered by it, and a game counts as shown
 * in the viewer's country by it (liveLocal.ts).
 *
 * The countries' names here are what i18n/places.ts knows ("USA", "UK", "Czechia"…), so they show in
 * Catalog's language. The Arab countries share their channels: together they're "Arabic".
 */
import { plainLetters } from './teamNames';

type Country = {
	name: string;
	/** Region codes (Settings → Services → Where to watch). */
	regions: string;
	/** Its own name, anywhere in a channel's or a league's. */
	called: RegExp;
	/** Short for it, as a channel's last word. */
	ending?: RegExp;
	/** Of that country, in a league's name ("Turkish Cup"). */
	of?: RegExp;
};

const COUNTRIES: Country[] = [
	{ name: 'USA', regions: 'us', called: /\b(usa|united states)\b/, ending: /^us$/ },
	{ name: 'UK', regions: 'gb uk', called: /\b(uk|united kingdom)\b/, of: /\b(england|english|scotland|scottish|scot|wales|welsh|british|northern ireland)\b/ },
	{ name: 'Canada', regions: 'ca', called: /\bcanada\b/, ending: /^ca$/, of: /\bcanadian\b/ },
	{ name: 'Ireland', regions: 'ie', called: /(?:^|[^n] )\bireland\b/, ending: /^ie$/, of: /(?:^|[^n] )\birish\b/ },
	{ name: 'Australia', regions: 'au', called: /\baustralia\b/, ending: /^au$/, of: /\baustralian\b/ },
	{ name: 'New Zealand', regions: 'nz', called: /\bnew zealand\b/, ending: /^nz$/ },
	{ name: 'South Africa', regions: 'za', called: /\bsouth africa\b/, of: /\bsouth african\b/ },
	{ name: 'Africa', regions: '', called: /\bafrique\b/ },
	{ name: 'Mexico', regions: 'mx', called: /\bmexico\b/, ending: /^mx$/, of: /\bmexican\b|\bliga mx\b/ },
	{ name: 'Brazil', regions: 'br', called: /\bbra[sz]il\b/, of: /\bbra[sz]ilian\b|\bbrasileir/ },
	{ name: 'Argentina', regions: 'ar', called: /\bargentina\b/, of: /\bargentin(e|ian|o)\b/ },
	{ name: 'Chile', regions: 'cl', called: /\bchile\b/, of: /\bchilean\b/ },
	{ name: 'Colombia', regions: 'co', called: /\bcol[ou]mbia\b/, of: /\bcolombian\b/ },
	{ name: 'Uruguay', regions: 'uy', called: /\buruguay\b/, of: /\buruguayan\b/ },
	{ name: 'Spain', regions: 'es', called: /\b(spain|espana)\b/, ending: /^es$/, of: /\bspanish\b|\bla ?liga\b(?! mx)|\basobal\b/ },
	{ name: 'Portugal', regions: 'pt', called: /\bportugal\b/, ending: /^pt$/, of: /\bportuguese\b|\bprimeira liga\b/ },
	{ name: 'France', regions: 'fr', called: /\bfrance\b/, ending: /^fr$/, of: /\bfrench\b|\bligue [12]\b/ },
	{ name: 'Italy', regions: 'it', called: /\bitaly\b/, ending: /^it$/, of: /\bitalian\b|\bcoppa italia\b/ },
	{ name: 'Germany', regions: 'de', called: /\bgermany\b/, ending: /^de$/, of: /\bgerman\b|\bbundesliga\b|\bdfb\b|^del\b/ },
	{ name: 'Austria', regions: 'at', called: /\baustria\b/, of: /\baustrian\b/ },
	{ name: 'Switzerland', regions: 'ch', called: /\bswitzerland\b/, of: /\bswiss\b/ },
	{ name: 'Netherlands', regions: 'nl', called: /\bnetherlands?\b/, ending: /^nl$/, of: /\bdutch\b|\beredivisie\b/ },
	{ name: 'Belgium', regions: 'be', called: /\bbelgium\b/, of: /\bbelgian\b/ },
	{ name: 'Poland', regions: 'pl', called: /\bpoland\b/, ending: /^pl$/, of: /\bpolish\b/ },
	{ name: 'Czechia', regions: 'cz', called: /\b(czechia|czech republic)\b/, ending: /^cz$/, of: /\bczech\b/ },
	{ name: 'Slovakia', regions: 'sk', called: /\bslovakia\b/, ending: /^sk$/, of: /\bslovak\b/ },
	{ name: 'Hungary', regions: 'hu', called: /\bhungary\b/, ending: /^hu$/, of: /\bhungarian\b/ },
	{ name: 'Romania', regions: 'ro', called: /\bromania\b/, ending: /^ro$/, of: /\bromanian\b|\bcupa romaniei\b/ },
	{ name: 'Bulgaria', regions: 'bg', called: /\bbulgaria\b/, ending: /^bg$/, of: /\bbulgarian\b/ },
	{ name: 'Greece', regions: 'gr', called: /\bgreece\b/, of: /\bgreek\b/ },
	{ name: 'Cyprus', regions: 'cy', called: /\bcyprus\b/, of: /\bcypriot\b/ },
	{ name: 'Turkey', regions: 'tr', called: /\bturki?(ye|ey)\b/, ending: /^tr$/, of: /\bturkish\b|\bsuper lig\b/ },
	{ name: 'Serbia', regions: 'rs', called: /\bserbia\b/, ending: /^sr$/, of: /\bserbian\b/ },
	{ name: 'Croatia', regions: 'hr', called: /\bcroatia\b/, of: /\bcroatian\b/ },
	{ name: 'Bosnia', regions: 'ba', called: /\bbosnia\b/, ending: /^bih$/, of: /\bbosnian\b/ },
	{ name: 'Albania', regions: 'al', called: /\balbania\b/, ending: /^al$/, of: /\balbanian\b/ },
	{ name: 'Denmark', regions: 'dk', called: /\bdenmark\b/, ending: /^dk$/, of: /\bdanish\b|\b888ligaen\b/ },
	{ name: 'Sweden', regions: 'se', called: /\bsweden\b/, ending: /^s[ew]$/, of: /\bswedish\b|^shl\b/ },
	{ name: 'Norway', regions: 'no', called: /\bnorway\b/, of: /\bnorwegian\b|\beliteserien\b/ },
	{ name: 'Russia', regions: 'ru', called: /\brussia\b/, of: /\brussian\b|\bkhl\b|\bvtb\b/ },
	{ name: 'Israel', regions: 'il', called: /\bisrael?\b/, of: /\bisraeli\b/ },
	{ name: 'India', regions: 'in', called: /\bindia\b/, ending: /^in$/, of: /\bindian\b/ },
	{ name: 'Pakistan', regions: 'pk', called: /\bpakistan\b/, ending: /^pk$/, of: /\bpakistani\b/ },
	{ name: 'Bangladesh', regions: 'bd', called: /\bbangladesh\b/, ending: /^bd$/ },
	{ name: 'Malaysia', regions: 'my', called: /\bmalaysia\b/, of: /\bmalaysian\b/ },
	{ name: 'Indonesia', regions: 'id', called: /\bindonesia\b/, of: /\bindonesian\b/ },
	{ name: 'Azerbaijan', regions: 'az', called: /\bazerbaijan\b/ },
	{
		name: 'Arabic',
		regions: 'ae qa sa eg jo kw ma dz tn iq om bh lb',
		called: /\b(arabic|uae|qatar|egypt|jordan|saudi|morocco|mena|kuwait|iraq|algeria|tunisia|oman|bahrain|lebanon)\b/,
		ending: /^ar$/,
		of: /\b(egyptian|jordanian|moroccan|botola|algerian|tunisian|iraqi|kuwaiti|lebanese)\b/
	}
];

/** Networks whose channels don't say where they're from. The first that fits counts. */
const NETWORKS: [string, RegExp][] = [
	['Malaysia', /^astro\b/],
	['South Africa', /^(supersport|dstv)\b/],
	['Arabic', /^(starzplay|alkass|abu dhabi|dubai|ontime|on sport|ssc|mbc|arryadia|beinsports? max)\b/],
	[
		'Canada',
		/^(tsn ?\d?|tva sports|rds|citytv|fight network|sportsnet (\d+|east|west|one|ontario|pacific|world))\b/
	],
	[
		'UK',
		/^(sky (sports\b|atlantic|crime|history|witness|arts)|tnt sports \d|bbc (one|two|three|four|news)|itv|channel [45]\b|dave$|e4\b|gold$|liverpool tv|lfc tv|pdc tv|racing tv|premier sports)/
	],
	['Germany', /^(magenta|sky sport bundesliga|sportdigital|sport1)\b/],
	['Australia', /^fox (cricket|footy|league)\b/],
	['Sweden', /^(tv4|v (film|sport))\b/],
	['Denmark', /^tv2 /],
	['Spain', /^(dazn laliga|movistar|laliga|teledeporte)/],
	['France', /^(canal\+ (formula|sport ?360)|automoto|rmc|l'equipe)/],
	['Ireland', /^rte\b/],
	['Romania', /^prima sport\b/],
	['Serbia', /^arena (sport|adrenalin|\d)/],
	['Croatia', /^sport ?klub\b/],
	['Poland', /^(tvp|polsat|eleven sports)\b/],
	['Pakistan', /^(ptv|ten) sports\b/],
	['India', /^(sony ten|star sports)\b/],
	['Brazil', /^(globo|sportv|premier)\b/],
	['Mexico', /^(las estrellas|nacion deportes|azteca|claro sports|canal ?5)\b/],
	[
		'USA',
		new RegExp(
			`^(${[
				'espn ?(\\d|u|ews|news|deportes)?$|espn (deportes|plus|unlimited)|espn\\b(?! (premium|\\d))|fs[12]\\b|fox (sports|soccer|business|news|weather|deportes|\\d)|fx\\b',
				'nfl|nba|nhl|mlb|mls season|acc network|sec network|big ten|cbs|nbc ?(sports|universo|\\d|ny)?|abc|cw|pbs|ion|tnt$|tbs|trutv|msg|nesn|yes network|masn|marquee|altitude|monumental',
				'space city|chicago sports|spectrum sportsnet|sportsnet (new york|pittsburgh|la)|usa network|peacock|paramount|prime video|apple tv|golf channel|tennis channel|wwe|willow|bein sports (xtra|en espanol)',
				'adult swim|ahc|a&e|amc|animal planet|bbc america|bet|boomerang|bravo|cartoon network|cinemax|cleo tv|cmt|cnbc|cnn|comedy central|comet|cooking channel|court tv|crime\\+',
				'destination america|discovery|disney|e! |fetv|freeform|fuse|fyi|game show|great american|grit|hallmark|headline news|hgtv|history|ifc|law & crime|lifetime|magnolia|ms now|mtv',
				'nat(ional)? geo|newsmax|newsnation|nick|oprah|own\\b|oxygen|reelz|rfd|science channel|smithsonian|starz|sundance|syfy|tcm|teennick|telemundo|the (food network|weather channel|hallmark)',
				'tlc|travel channel|tv ?land|tv one|unimas|universal kids|univision|vh1|vice|we ?tv'
			].join('|')})`
		)
	]
];

const plain = (text: string) => plainLetters(text).replace(/[()/:]/g, ' ').replace(/\s+/g, ' ').trim();

const known = new Map<string, string>();
/** Where a channel is from by its name ("Sky Sport 1 NZ" → "New Zealand"), or '' when it doesn't say. */
export function countryOf(channel: string): string {
	let country = known.get(channel);
	if (country === undefined) known.set(channel, (country = readCountry(plain(channel))));
	return country;
}

function readCountry(name: string): string {
	// The last word says it for most: "Sky Sports F1 DE".
	const last = name.split(' ').at(-1)!;
	const short = COUNTRIES.find((one) => one.ending?.test(last));
	if (short) return short.name;
	// (More than one: the last, as in "beIN SPORTS 1 Turkey".)
	const named = COUNTRIES.map((one) => ({ name: one.name, at: name.search(one.called) })).filter((one) => one.at >= 0);
	if (named.length) return named.reduce((a, b) => (b.at > a.at ? b : a)).name;
	return NETWORKS.find(([, networks]) => networks.test(name))?.[0] ?? '';
}

/** The channels' name for a Where to watch region ("US" → "USA"), or '' when none of them is from there. */
export const countryForRegion = (region: string): string =>
	(region && COUNTRIES.find((one) => one.regions.split(' ').includes(region.toLowerCase()))?.name) || '';

/** The countries a league's name says it's from: "Greece - Super League" → ["Greece"], "NBA" → []. */
export function countriesOfLeague(league: string): string[] {
	const name = plain(league);
	// (Its own name first: "Austria - Bundesliga" isn't Germany's too.)
	const named = COUNTRIES.filter((one) => one.called.test(name));
	return (named.length ? named : COUNTRIES.filter((one) => one.of?.test(name))).map((one) => one.name);
}

/** Whether a side of a game is that country's own team ("Canada U20", "Netherlands W"). */
export function isNationalTeam(side: string, country: string): boolean {
	const entry = COUNTRIES.find((one) => one.name === country);
	const name = plain(side).replace(/\b(w|women|u ?-?\d\d)\b/g, '').replace(/\s+/g, ' ').trim();
	if (!name) return false;
	if (entry?.called && name.replace(entry.called, '').trim() === '') return true;
	// The UK's teams play under their home nations' names more often than "United Kingdom".
	return country === 'UK' && /\b(england|scotland|wales|northern ireland)\b/.test(name) && name.replace(/\b(england|scotland|wales|northern ireland)\b/g, '').trim() === '';
}
