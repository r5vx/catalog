/**
 * When SoccerFull's matches were played. The site doesn't say, so in Replays every one of them stood behind the
 * official channels' 124,000 older videos. ESPN's list of the league's matches does (a month at a time).
 */
import { atMost } from './atMost';
import { compared, sameGame } from './sameGame';
import { listsFor } from './teamArt';
import type { Replay } from './sources/replays';

/** The site's pages hold each league's newest 24 matches: with a winter break, a few months. */
const MONTHS_BACK = 4;
/** A match that isn't in its league's month: that month isn't asked for again sooner. */
const AGAIN_MS = 3 * 60 * 60_000;
const askedAt = new Map<string, number>();

/** (Only who played counts here, so all of them "start" together.) */
const teamsIn = (title: string) => compared({ id: '', sport: 'soccer', league: '', title, start: 0, channels: [] });

/** A match with its two clubs, by their long names and by their short ones ("Stade Rennais", "Rennes"). */
type Played = { day: string; teams: ReturnType<typeof teamsIn>[] };
type Espn = { date?: string; competitions?: { competitors?: { team?: { displayName?: string; shortDisplayName?: string } }[] }[] };

async function playedIn(path: string, month: string): Promise<Played[]> {
	const key = `${path}|${month}`;
	if (Date.now() - (askedAt.get(key) ?? 0) < AGAIN_MS) return [];
	const resp = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${month}&limit=200`, { signal: AbortSignal.timeout(8000) });
	if (!resp.ok) return [];
	const { events = [] } = (await resp.json()) as { events?: Espn[] };
	askedAt.set(key, Date.now());
	return events.flatMap(({ date, competitions }) => {
		const [a, b] = competitions?.[0]?.competitors?.map((side) => side.team) ?? [];
		if (!date || !a || !b) return [];
		return [{ day: date.slice(0, 10), teams: [teamsIn(`${a.displayName} vs ${b.displayName}`), teamsIn(`${a.shortDisplayName} vs ${b.shortDisplayName}`)] }];
	});
}

/** "202612", so many months ago. */
function monthBack(back: number): string {
	const now = new Date(Date.now());
	const month = new Date(now.getFullYear(), now.getMonth() - back, 1);
	return `${month.getFullYear()}${String(month.getMonth() + 1).padStart(2, '0')}`;
}

/** Puts the day into each of these matches that hasn't one yet. Waits at most `waitMs`; what comes later is still put in. */
export async function findSoccerDays(replays: Replay[], waitMs = 4000): Promise<void> {
	const leagues = new Map<string, Replay[]>();
	for (const replay of replays) {
		const [path] = replay.date ? [] : listsFor(replay);
		if (path) leagues.set(path, [...(leagues.get(path) ?? []), replay]);
	}
	await atMost(waitMs, Promise.all([...leagues].map(async ([path, matches]) => {
		const wanted = matches.map((replay) => ({ replay, teams: teamsIn(replay.title) }));
		// (The newest month first: the same two clubs meet again half a season later.)
		for (let back = 0; back < MONTHS_BACK && wanted.some(({ replay }) => !replay.date); back++) {
			const played = await playedIn(path, monthBack(back)).catch(() => []);
			for (const { replay, teams } of wanted) replay.date ||= played.find((match) => match.teams.some((names) => sameGame(names, teams) !== null))?.day ?? '';
		}
	})));
}
