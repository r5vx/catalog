import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { works } from './official';
import { prepareReplays, type FeedItem, type PreparedReplays } from './replayFeed';
import { isPublisherReplay, notAGame, sports, type SportsReplay } from './replayRules';
import { newReplays } from './newReplays';
import type { Replay } from './replays';

/**
 * What a channel's videos are, shown on each card: "Other" mixed esports, the Olympics and
 * athletics under bare upload titles like "GX v VIT | 2025 LEC Summer | …", and the owner couldn't
 * tell what half of them were (2026-11-26). Sports channels show their own name.
 */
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

/**
 * The channels' full games: the big list (data/sports-replays.json: 28 MB, 124,000 games, made
 * once up to 2026-11-29) with the official ones and the new ones found since. Read the first time
 * Live TV's replays or a replay need it, and let go again after DROP_MS unused: it was built into
 * the server and kept from the first YouTube play until Catalog closed, about 90 MB of the
 * server's memory (2026-12-10, "the app sits around 1,050 MB").
 */
type ReplayList = {
	records: Map<string, SportsReplay>;
	languageCopies: Map<string, SportsReplay>;
	/** Live TV's feed of them, made and sorted once (replayFeed.ts). */
	feed: PreparedReplays | null;
	/** Which version of newReplays.ts's list was taken in. */
	newSeen: number;
};
const DROP_MS = 10 * 60 * 1000;
let loaded: ReplayList | null = null;
let dropTimer: ReturnType<typeof setTimeout> | undefined;

function replayList(): ReplayList {
	clearTimeout(dropTimer);
	dropTimer = setTimeout(() => (loaded = null), DROP_MS);
	dropTimer.unref?.();
	loaded ??= buildList();
	takeInNew(loaded);
	return loaded;
}

/** The big list from the data folder (beside the app; `data/` in the project). */
function readBigList(): SportsReplay[] {
	const dir = process.env.CATALOG_DATA ?? join(process.cwd(), 'data');
	try {
		return JSON.parse(readFileSync(join(dir, 'sports-replays.json'), 'utf8')) as SportsReplay[];
	} catch (error) {
		console.error('[replays] list not read', error);
		return [];
	}
}

/**
 * The pre-2009 NFL games from pro-football-archive.com (scripts/build-football-archive.mjs), as
 * rows of the same shape: each an upload on YouTube, one per game (its primary video). Kept in
 * their own small file so the 28 MB list stays as it was.
 */
function readArchiveList(): SportsReplay[] {
	const dir = process.env.CATALOG_DATA ?? join(process.cwd(), 'data');
	try {
		const rows = JSON.parse(readFileSync(join(dir, 'football-archive.json'), 'utf8')) as SportsReplay[];
		return Array.isArray(rows) ? rows : [];
	} catch {
		return [];
	}
}

function buildList(): ReplayList {
	const list: ReplayList = { records: new Map(), languageCopies: new Map(), feed: null, newSeen: -1 };
	for (const w of works) {
		if (isPublisherReplay(w)) list.records.set(w.videoId, { videoId: w.videoId, channel: w.channel, uploadTitle: w.uploadTitle, date: w.title.slice(0, 10), sport: sports[w.channel] });
	}
	for (const row of readBigList()) addRow(list, row, false);
	for (const row of readArchiveList()) addRow(list, row);
	return list;
}

/**
 * One game from the lists, unless it isn't a game or is another language's copy of one kept. The
 * big list's row replaces an official one with the same video; a new one never does (`onlyNew`).
 */
function addRow(list: ReplayList, row: SportsReplay, onlyNew = true): boolean {
	if ((onlyNew && list.records.has(row.videoId)) || notAGame(row) || languageCopy(list, row)) return false;
	list.records.set(row.videoId, row);
	return true;
}

/**
 * The same match uploaded once per language ("FULL REPLAY (हिंदी): FC Goa vs Kerala Blasters FC" and
 * "(English)"): one card, the English one or the one without a language. Only titles that name a
 * language are joined, so a tournament day's separate parts with one title stay apart.
 */
const LANGUAGE = /\s*\((?:english|hindi|हिंदी|bengali|malayalam|tamil|telugu|kannada|español|spanish|portuguese|português|french|français|arabic|korean|japanese)\)/i;
/** English or no language named beats another language. */
const rank = (title: string) => (!LANGUAGE.test(title) ? 2 : /\(english\)/i.test(title) ? 1 : 0);
function languageCopy(list: ReplayList, row: SportsReplay): boolean {
	// (Only the first 60 letters: YouTube cuts long titles at 100 characters, and a Hindi name in
	// front ends the copy's title sooner — "… | MG ISL 2026-2" beside "… | MG ISL 2026-27".)
	const key = `${row.channel}|${row.date}|${row.uploadTitle.replace(LANGUAGE, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60)}`;
	const kept = list.languageCopies.get(key);
	if (!kept) {
		list.languageCopies.set(key, row);
		return false;
	}
	// (Two uploads with the same title and no language named are separate parts: both stay.)
	if (!LANGUAGE.test(row.uploadTitle) && !LANGUAGE.test(kept.uploadTitle)) return false;
	if (rank(row.uploadTitle) > rank(kept.uploadTitle)) {
		// This one wins: the one kept before goes.
		list.records.delete(kept.videoId);
		list.languageCopies.set(key, row);
		return false;
	}
	return true;
}

/**
 * New full games from the same channels, found by newReplays.ts since the list was made (owner,
 * 2026-12-10: "auto add the replays with like a title filter"). Taken in when that list changes;
 * they go through the same not-a-game and language checks as the list itself.
 */
function takeInNew(list: ReplayList): void {
	const { version, rows } = newReplays();
	if (version === list.newSeen) return;
	list.newSeen = version;
	for (const row of rows) if (addRow(list, row)) list.feed = null;
}

export const videoPicture = (video: string) => `https://i.ytimg.com/vi/${video}/hqdefault.jpg`;

/** A channel's replay by its video, as the sites' are (its id is "channel:<video>"), or null when it isn't one listed here. */
export function channelReplay(video: string): Replay | null {
	const row = replayList().records.get(video);
	if (!row) return null;
	return {
		id: `channel:${video}`,
		sport: row.sport,
		league: row.channel,
		title: cardTitle(row.uploadTitle).title,
		date: row.dateApprox ? '' : row.date,
		poster: videoPicture(video),
		page: '',
		upload: row.uploadTitle
	};
}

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
// (And "FULL EVENT: " / "FULL MATCH: ", WWE Vault's, which led its cards, 2026-12-10.)
const LEAD = /^(?:full replay|replay|re-?live|live|full (?:event|match|game|race))\s*(?:\([^)]*\))?\s*:\s*/i;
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
	// (Flags are pairs of regional letters, not pictographs: "Kuwait SC 🇰🇼" kept them, 2026-12-10.)
	text = text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F1E6}-\u{1F1FF}]/gu, '').replace(/ {2,}/g, ' ');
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

/** The channels' replays as Live TV's feed lists them, made and sorted once (replayFeed.ts). */
export function channelReplayFeed(): PreparedReplays {
	const list = replayList();
	return (list.feed ??= prepareReplays(
		Array.from(list.records.values(), (row): FeedItem => {
			const { title, event } = cardTitle(row.uploadTitle);
			const kind = kindOf(row.channel, row.game);
			const year = row.date.slice(0, 4);
			const day = !row.dateApprox ? replayDay(row.date) : event.includes(year) ? '' : year;
			return {
				from: 'channel',
				id: row.videoId,
				sport: row.sport,
				kind,
				title,
				line: [row.channel === kind ? '' : row.channel, event, day].filter(Boolean).join(' · '),
				date: row.date,
				// (Made from its video when it's shown: 124,000 addresses take up room.)
				poster: null,
				channel: row.channel
			};
		})
	));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Nov 29, 2026" (written out by hand: the browser's date words took about a second for all of them). */
function replayDay(date: string): string {
	const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (!m || +m[2] < 1 || +m[2] > 12) return '';
	return `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}`;
}
