import type { Sport } from '../../live';
import { works, type OfficialWork } from './official';
import { videoListing } from './videoListing';
import inventory from './sports-replays.json';
import { prepareReplays, type FeedItem, type PreparedReplays } from './replayFeed.js';

type SportsReplay = { videoId: string; channel: string; uploadTitle: string; date: string; sport: Sport; game?: string; seconds?: number; dateApprox?: boolean };
const sportsReplays = inventory as SportsReplay[];
const CHANNEL_GROUPS: Partial<Record<Sport, string[]>> = {
	other: ['Action Streaming Live', 'beIN SPORTS Asia', 'Bleacher Report', 'CBS Sports', 'DAZN Canada', 'ESPN', 'FOX Sports', 'House of Highlights', 'NBC Sports', 'Netflix Sports', 'Sky Sports', 'TNT Sports Brasil'],
	soccer: [
		'AFC Clubs', 'AFC National Teams', 'Bundesliga', 'CON.C.A.C.A.F.', 'CONMEBOL', 'FIFA', 'Indian Super League',
		'Japanese High School Football', 'LaLiga', 'Ligue 1', 'Major League Soccer', 'Premier League',
		'Sky Sports Premiere League', 'Serie A',
		'The Emirates FA Cup', 'UEFA'
	],
	football: ['NFL'],
	basketball: ['NBA'],
	baseball: [
		'CPBL', 'Japanese Industrial League', 'KBO League', 'MLB', 'MLB Vault', 'Nippon Professional Baseball',
		'Virtual Kokou Yakyu', 'World Baseball Classic', 'Pacific League English', 'HOY'
	],
	hockey: ['NHL', 'On Ice Perspectives'],
	tennis: ['Australian Open', 'US Open Tennis Championships', 'Wimbledon'],
	fighting: ['All Elite Wrestling', 'UFC - Ultimate Fighting Championship', 'WWE', 'WWE on Netflix', 'WWE Vault'],
	motorsport: [
		'24 Heures du Mans', 'ADAC RAVENOL 24h Nürburgring', 'FIA – Fédération Internationale de l\'Automobile',
		'FIA World Endurance Championship', 'FIA World Rally Championship', 'fim-moto', 'Formula 1', 'Formula E',
		'GTWorld', 'IMSA', 'INDYCAR on FOX', 'MotoGP', 'NASCAR', 'NASCAR Classics', 'NTT INDYCAR SERIES', 'Nürburgring'
	],
	cricket: ['Big Bash League'],
	golf: ['PGA TOUR', 'TGL', 'The Masters'],
	rugby: ['World Rugby'],
	esports: [
		'BLAST Premier', 'BLAST Premier CS2 Highlights', 'BLAST Premier VOD Archive', 'BLAST SLAM Dota 2',
		'Classic Tetris', 'ESL Archives', 'ESL Counter-Strike', 'ESL Counter-Strike Highlights', 'ESL Dota 2',
		'Excel Esports', 'iRacing', 'LCK', 'LCK Global', 'LEC', 'Rainbow Six Esports',
		'Rainbow Six Esports Match Vods', 'Rocket League Esports', 'StarLadder CS2',
		'StarLadder CS2 Highlights', 'StarLadder CS2 LIVE', 'VGBootCamp', 'VGBootcamp'
	],
	olympics: [
		'International Judo Federation', 'ISSF - International Shooting Sport Federation',
		'Olympics', 'Paralympics', 'Skating ISU', 'World Archery', 'World Athletics'
	],
	darts: ['Professional Darts Corporation'],
	pool: ['Matchroom Pool USA', 'Ultimate Pool UK', 'Ultimate Pool USA', 'World Heyball Tour'],
	chess: ['FIDE Chess'],
	poker: ['World Poker Tour'],
	sailing: ['America\'s Cup', 'SailGP'],
	action: ['Arcteryx', 'Drone Racing League', 'Overtime', 'Red Bull', 'World Airsoft Games', 'World Surf League'],
	shooting: [
		'F-Class Points Series', 'National Rifle League Hunter', 'Practical Competition Shooting League/ PCSL',
		'Precision Rifle Series PRS', 'Shooting USA', 'UAE SWAT Challenge'
	],
	robots: ['Battlebots', 'National Havoc Robot League/NHRL'],
	pickleball: ['PPA Asia Tour'],
	badminton: ['Badminton World Federation/BWF TV']
};
const sports = Object.fromEntries(
	Object.entries(CHANNEL_GROUPS).flatMap(([sport, channels]) => (channels ?? []).map((channel) => [channel, sport]))
) as Record<string, Sport>;

export function isPublisherReplay(w: OfficialWork) {
	if (w.type !== 'replay' || w.collectionOnly || !sports[w.channel] || !w.year || !/^\d{4}-\d{2}-\d{2}/.test(w.title)) return false;
	const t = w.uploadTitle.replace(/\s+/g, ' ');
	if (/\b(highlights?|condensed|clips?|teasers?|preview|trailer|recap|rehearsal|upcoming|livestream|part [1-9]|ceremony|press conference)\b/i.test(t)) return false;
	// These official archives label whole broadcasts by series or session instead of “full game”.
	if (w.channel === 'NBA' && /#NBATogetherLive/i.test(t)) return true;
	if (w.channel === 'NHL' && /^NHL Classic Games:/i.test(t)) return true;
	if (w.channel === 'World Athletics' && /Day \d+ (Morning|Afternoon|Evening) Session/i.test(t)) return true;
	if (w.channel === 'Rocket League Esports' && /\bDay \d+\b/i.test(t) && /\b(?:RLCS|Rocket League World Championship)\b/i.test(t)) return true;
	if (w.channel === 'BLAST Premier VOD Archive' && /\bFull Counter-Strike Match VOD\b/i.test(t)) return true;
	if (w.channel === 'LaLiga' && /\bpartido completo\b/i.test(t)) return true;
	if (w.channel === 'MLB Vault' && /\bClassic Games$|\bWorld Series Game \d+ in FULL\b/i.test(t)) return true;
	if (w.channel === 'MLB' && /#MLBAtHome\b/i.test(t)) return true;
	if (w.channel === 'NFL' && /\bFULL (?:NFC Wild Card|ELECTRIC) GAME\b/i.test(t)) return true;
	if (w.channel === 'The Masters' && /^Watch the Final Round of the \d{4} Masters Tournament$/i.test(t)) return true;
	if (w.channel === 'Excel Esports' && /^FMWC Battle of 16 - .+ Session\b/i.test(t)) return true;
	return /\b(?:full(?:[- ]length| archived?| race| cs2| match)? (?:games?|matches|match|races?|replays?|event|vod)|final round broadcast|replay course)\b/i.test(t) ||
		(/^(MLB|World Baseball Classic|ESL Archives|LEC|LCK Global|LCK|StarLadder CS2|Rainbow Six Esports Match Vods|CON\.C\.A\.C\.A\.F\.)$/.test(w.channel) && /\s(?:v\.?|vs\.?|@)\s/i.test(t));
}
const KINDS: Record<string, string> = {
	'BLAST Premier': 'Counter-Strike 2',
	'BLAST Premier CS2 Highlights': 'Counter-Strike 2',
	'BLAST Premier VOD Archive': 'Counter-Strike 2',
	'BLAST SLAM Dota 2': 'Dota 2',
	'Classic Tetris': 'Tetris',
	'ESL Archives': 'Counter-Strike 2',
	'ESL Counter-Strike': 'Counter-Strike 2',
	'ESL Counter-Strike Highlights': 'Counter-Strike 2',
	'ESL Dota 2': 'Dota 2',
	'Excel Esports': 'Microsoft Excel',
	iRacing: 'Sim racing',
	LEC: 'League of Legends',
	'LCK Global': 'League of Legends',
	LCK: 'League of Legends',
	'Rainbow Six Esports': 'Rainbow Six Siege',
	'Rainbow Six Esports Match Vods': 'Rainbow Six Siege',
	'Rocket League Esports': 'Rocket League',
	'StarLadder CS2': 'Counter-Strike 2',
	'StarLadder CS2 Highlights': 'Counter-Strike 2',
	'StarLadder CS2 LIVE': 'Counter-Strike 2',
	VGBootCamp: 'Super Smash Bros.',
	VGBootcamp: 'Super Smash Bros.',
	Olympics: 'Olympics',
	'World Athletics': 'Athletics',
	'MLB Vault': 'MLB',
	'WWE Vault': 'WWE',
	'NASCAR Classics': 'NASCAR',
	'NTT INDYCAR SERIES': 'IndyCar',
	'FIA World Endurance Championship': 'World Endurance',
	'24 Heures du Mans': 'Le Mans',
	'US Open Tennis Championships': 'US Open',
	'Pacific League English': 'Japanese baseball',
	HOY: 'Japanese baseball',
	'AFC National Teams': 'AFC',
	'CON.C.A.C.A.F.': 'CONCACAF'
};
const kindOf = (channel: string, game?: string) => game ?? KINDS[channel] ?? (sports[channel] === 'esports' ? 'Other esports' : channel);

type ReplayRecord = SportsReplay & { work: OfficialWork };
const records = new Map<string, ReplayRecord>();
for (const w of works.filter(isPublisherReplay).sort((a,b) => Number(!!b.desktopVerified)-Number(!!a.desktopVerified) || b.title.slice(0,10).localeCompare(a.title.slice(0,10)) || a.videoId.localeCompare(b.videoId))) {
	records.set(w.videoId, { videoId: w.videoId, channel: w.channel, uploadTitle: w.uploadTitle, date: w.title.slice(0, 10), sport: sports[w.channel], work: w });
}
/*
 * Uploads in the channel audit that aren't games (owner, 2026-11-29: "only keep the full games"):
 * previews and pre/post-game shows, recaps, talk shows, award shows, practice streams, short
 * highlight cuts and phone-shaped (vertical) copies, about 470 of 124,149. Whole event broadcasts
 * stay: esports, action sports and robot fights' "FULL SHOW" days, qualifying, Olympic ceremonies.
 */
const EVENT_SHOWS = new Set<Sport>(['esports', 'action', 'robots', 'olympics']);
const FULL_GAME = /\bfull (?:game|match|race)\b/i;
export function notAGame(row: Pick<SportsReplay, 'uploadTitle' | 'sport' | 'seconds'>): boolean {
	const t = row.uploadTitle;
	if (/\bvertical\b/i.test(t)) return true;
	if (/\bgame previews?\b|\bpreviews?\b|\bpredictions?\b|\bpre-?(?:game|match|race|show)\b|\bpost-?(?:game|match|race|show)\b|\bwhat to watch\b/i.test(t) && !FULL_GAME.test(t)) return true;
	if (/\beverything (?:that )?happened\b|\bin review\b|\bwrap-?up\b/i.test(t) || (/\brecap\b/i.test(t) && !FULL_GAME.test(t))) return true;
	if (/\bpodcast\b|\bpress conference\b|\bmedia (?:briefing|day)\b|\binterview\b|\bdebate\b|\breaction\b|\bwatch ?(?:along|party)\b|\bdraft\b|\bdocumentary\b|\bvlog\b|\bpod\b/i.test(t)) return true;
	if (/\bfull show\b/i.test(t) && !EVENT_SHOWS.has(row.sport)) return true;
	if (/\bawards?\b|\bgala\b|\b(?:group|playoff|tournament) draw\b|\bfan ?fest\b/i.test(t) && !FULL_GAME.test(t)) return true;
	if (/\b(?:batting|live|open|team) practice\b|\bpractice stream\b|\bwarm-?ups?\b/i.test(t) && !/\bfree practice\b/i.test(t)) return true;
	if (/\bhighlights\b/i.test(t) && !FULL_GAME.test(t) && (row.seconds ?? 0) < 1800) return true;
	return false;
}

/**
 * The same match uploaded once per language ("FULL REPLAY (हिंदी): FC Goa vs Kerala Blasters FC" and
 * "(English)"): one card, the English one or the one without a language. Only titles that name a
 * language are joined, so a tournament day's separate parts with one title stay apart.
 */
const LANGUAGE = /\s*\((?:english|hindi|हिंदी|bengali|malayalam|tamil|telugu|kannada|español|spanish|portuguese|português|french|français|arabic|korean|japanese)\)/i;
const languageCopies = new Map<string, SportsReplay>();
/** English or no language named beats another language. */
const rank = (title: string) => (!LANGUAGE.test(title) ? 2 : /\(english\)/i.test(title) ? 1 : 0);
function languageCopy(row: SportsReplay): boolean {
	const key = `${row.channel}|${row.date}|${row.uploadTitle.replace(LANGUAGE, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
	const kept = languageCopies.get(key);
	if (!kept) {
		languageCopies.set(key, row);
		return false;
	}
	// (Two uploads with the same title and no language named are separate parts: both stay.)
	if (!LANGUAGE.test(row.uploadTitle) && !LANGUAGE.test(kept.uploadTitle)) return false;
	if (rank(row.uploadTitle) > rank(kept.uploadTitle)) {
		// This one wins: the one kept before goes.
		records.delete(kept.videoId);
		languageCopies.set(key, row);
		return false;
	}
	return true;
}

for (const row of sportsReplays) {
	if (notAGame(row) || languageCopy(row)) continue;
	const work: OfficialWork = {
		videoId: row.videoId,
		title: `${row.date} — ${row.uploadTitle}`,
		year: Number(row.date.slice(0, 4)),
		type: 'replay',
		channel: row.channel,
		uploadTitle: row.uploadTitle
	};
	records.set(row.videoId, { ...row, work });
}
const replays = [...records.values()];
const ids = new Map(replays.map((row) => [row.videoId, row.work]));
export const publisherReplay = (id: string) => ids.get(id);

/**
 * What a channel's videos are, shown on each card: "Other" mixed esports, the Olympics and
 * athletics under bare upload titles like "GX v VIT | 2025 LEC Summer | …", and the owner couldn't
 * tell what half of them were (2026-11-26). Sports channels show their own name.
 */
/** Korean words in LCK titles, in English. */
const KOREAN: [RegExp, string][] = [
	[/그룹 스테이지/g, 'Group Stage'],
	[/녹아웃 스테이지/g, 'Knockout Stage'],
	[/스위스 스테이지/g, 'Swiss Stage'],
	[/퍼스트 스탠드 토너먼트/g, 'First Stand'],
	[/월드 챔피언십/g, 'World Championship'],
	[/미드 시즌 인비테이셔널/g, 'Mid-Season Invitational'],
	[/플레이오프/g, 'Playoffs'],
	[/결승전?/g, 'Final'],
	[/16강/g, 'Round of 16'],
	[/8강/g, 'Quarterfinal'],
	[/4강/g, 'Semifinal'],
	[/녹아웃/g, 'Knockout'],
	[/정규 리그/g, 'Regular Season']
];

/** Words that say nothing about which game it is ("Full CS2 Match VOD", "Full Replays"). */
const FILLER = /^(?:full(?: cs2)?(?: match| game| replays?| race| event)?(?: vod)?|vod|full length|highlights?|live(?: now)?|re-?live|replay|full replay(?: \([^)]*\))?)$/i;
/**
 * "LIVE: ", "FULL REPLAY (English): ", "RE-LIVE | " in front of the match: 3,713 uploads start that
 * way, and some cards were titled just "LIVE" (2026-11-29).
 */
const LEAD = /^(?:full replay|replay|re-?live|live)\s*(?:\([^)]*\))?\s*:\s*/i;
/** A capital LIVE as a label ("LIVE Round of 64"), not "Live Practice". */
const LEAD_WORD = /^(?:LIVE|RE-?LIVE)\s+(?=\S)/;
/** Some channels part their titles with a capital I ("LIVE I Race 1 I Indianapolis I …"). */
const I_PARTS = /(?:\s+I\s+.*){2,}/;

/**
 * An upload title split into what's on the card: the match ("GIANTX vs. Team Vitality", or two
 * at once on LCK days: "BRO vs DRX · DNF vs NS") and the event ("2025 LEC Summer · Week 1 Day 3").
 * Without a match (Olympics, athletics) the first part is the title.
 */
export function cardTitle(upload: string): { title: string; event: string } {
	let text = upload;
	for (const [korean, english] of KOREAN) text = text.replace(korean, english);
	// (No emoji in Catalog: "Full Replay! 🥇 Women's High Jump Final" shows without it.)
	text = text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '');
	if (I_PARTS.test(text)) text = text.replace(/\s+I\s+/g, ' | ');
	const parts = text
		.split(/\s+(?:\||\/\/|-|–|—)\s+/)
		.map((part) => part.replace(/\s+/g, ' ').trim().replace(LEAD, '').replace(LEAD_WORD, ''))
		.filter((part) => part && !FILLER.test(part) && !/[ㄱ-힝]/.test(part));
	const isMatch = (part: string) => /\s(?:vs?\.?|@)\s/i.test(part);
	const matches = parts.filter(isMatch);
	const rest = parts.filter((part) => !isMatch(part));
	if (!matches.length) return { title: rest[0] ?? text.trim(), event: rest.slice(1).join(' · ') };
	// A short and a long name for one match ("GX v VIT" and "GIANTX vs. Team Vitality Game 1"):
	// the long one. Several matches of the same length (two games in one video): all of them.
	const longest = matches.reduce((a, b) => (b.length > a.length ? b : a));
	const shortest = matches.reduce((a, b) => (b.length < a.length ? b : a));
	const title = longest.length > shortest.length * 1.6 ? longest : matches.join(' · ');
	return { title, event: rest.join(' · ') };
}
/**
 * A page of channel replays, each one checked with YouTube before it's shown (owner, 2026-11-26:
 * "why cant we just make sure they all work ourselves"), so the cards are only ones that play.
 * A removed or private video is skipped and kept skipped for a day.
 */
export async function publisherReplayPage(params: URLSearchParams) {
	const allowed = (params.get('sports') || '').split(',').filter(Boolean);
	const sport = params.get('sport') || 'all';
	const words = (params.get('q') || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
	const candidates = replays.filter((row) =>
		(!allowed.length || allowed.includes(row.sport)) &&
		words.every((term) => `${row.channel} ${kindOf(row.channel, row.game)} ${row.work.title} ${row.sport}`.toLowerCase().includes(term))
	);
	const counts: Record<string,number> = {};
	for (const row of candidates) counts[row.sport] = (counts[row.sport] || 0) + 1;
	const filtered = candidates.filter((row) => sport === 'all' || row.sport === sport);
	let offset = Math.min(filtered.length, Math.max(0, Math.trunc(Number(params.get('offset'))) || 0));
	const items: { sport: Sport; id: string; title: string; event: string; kind: string; date: string; upload: string; channel: string; year: number | null | undefined; poster: string }[] = [];
	// (At most four rounds of asking per page, so a run of removed videos can't hold the page up.)
	for (let round = 0; round < 4 && offset < filtered.length && items.length < 12; round++) {
		const batch = filtered.slice(offset, offset + 12 - items.length);
		offset += batch.length;
		const listed = await Promise.all(batch.map((row) => videoListing(row.videoId)));
		batch.forEach((row, i) => {
			if (listed[i] === 'unavailable') return;
			const { title, event } = cardTitle(row.uploadTitle);
			items.push({ sport:row.sport, id:row.videoId, title, event, kind:kindOf(row.channel, row.game), date:row.date, upload:row.uploadTitle, channel:row.channel, year:row.work.year, poster:`https://i.ytimg.com/vi/${row.videoId}/hqdefault.jpg` });
		});
	}
	return { items, counts, next:offset < filtered.length ? offset : null };
}

/** The channels' replays as Live TV's feed lists them, made and sorted once (replayFeed.js). */
let feed: PreparedReplays | null = null;
export function publisherReplayFeed(): PreparedReplays {
	return (feed ??= prepareReplays(publisherReplayItems()));
}

function publisherReplayItems(): FeedItem[] {
	return replays.map((row) => {
		const { title, event } = cardTitle(row.uploadTitle);
		return {
			from: 'channel',
			id: row.videoId,
			sport: row.sport,
			...(row.sport === 'esports' ? { game: kindOf(row.channel, row.game) } : {}),
			title,
			line: [row.channel, event, row.dateApprox ? row.date.slice(0, 4) : replayDay(row.date)].filter(Boolean).join(' · '),
			date: row.date,
			poster: `https://i.ytimg.com/vi/${row.videoId}/hqdefault.jpg`,
			channel: row.channel
		};
	});
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Nov 29, 2026" (written out by hand: the browser's date words took about a second for all of them). */
function replayDay(date: string): string {
	const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (!m || +m[2] < 1 || +m[2] > 12) return '';
	return `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}`;
}
