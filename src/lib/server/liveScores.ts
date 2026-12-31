/**
 * Live scores for Live TV's games (the owner's pick of ideas, 2026-10-25), from ESPN's public
 * scoreboards (site.api.espn.com/apis/site/v2/sports/<sport>/<league>/scoreboard, no key) — the
 * same leagues the team pictures come from (teamArt.ts). A game is matched to ESPN's by its two
 * teams' names as the picture found them, and by when it starts: two teams can play twice in a day.
 * Each scoreboard is kept 45 s.
 *
 * Besides the score, ESPN's state settles "On now": a game that's over leaves it on time, and one
 * in overtime stays (isOnNow in src/lib/live.ts).
 */
import { atMost } from './atMost';
import type { GameScore, LiveGame } from '$lib/live';

const KEEP_MS = 45_000;

/** Lists that only give a handful of featured games unless asked for a whole division. */
const WHOLE_DIVISION: Record<string, string> = {
	'football/college-football': 'groups=80',
	'basketball/mens-college-basketball': 'groups=50',
	'basketball/womens-college-basketball': 'groups=50'
};

type Played = { start: number; names: [string, string]; scores: [string, string]; state: GameScore['state']; detail: string };
/** A scoreboard's games, by their two teams. */
type Board = Map<string, Played[]>;
/** Each league's as last had, and when it was last asked for. */
const boards = new Map<string, { asked: number; board: Promise<Board> }>();

const pairKey = (a: string, b: string) => [a, b].sort().join('|');

/** Null when ESPN didn't answer. */
async function fetchBoard(path: string): Promise<Board | null> {
	const board: Board = new Map();
	try {
		const extra = WHOLE_DIVISION[path] ? `&${WHOLE_DIVISION[path]}` : '';
		const resp = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?limit=300${extra}`, { signal: AbortSignal.timeout(8000) });
		if (!resp.ok) return null;
		type Espn = {
			date?: string;
			competitions?: {
				status?: { type?: { state?: string; shortDetail?: string } };
				competitors?: { team?: { displayName?: string }; score?: string }[];
			}[];
		};
		const events = ((await resp.json())?.events ?? []) as Espn[];
		for (const event of events) {
			const game = event.competitions?.[0];
			const sides = game?.competitors ?? [];
			const state = game?.status?.type?.state;
			if (sides.length !== 2 || (state !== 'pre' && state !== 'in' && state !== 'post')) continue;
			const names = sides.map((s) => s.team?.displayName ?? '') as [string, string];
			if (!names[0] || !names[1]) continue;
			const played: Played = {
				start: Date.parse(event.date ?? ''),
				names,
				scores: sides.map((s) => s.score ?? '0') as [string, string],
				state,
				detail: game?.status?.type?.shortDetail ?? ''
			};
			board.set(pairKey(...names), [...(board.get(pairKey(...names)) ?? []), played]);
		}
		return board;
	} catch {
		return null;
	}
}

/** A league's scoreboard: the one from before while the next is fetched (pages never wait on it), and when ESPN doesn't answer. */
function boardFor(path: string): Promise<Board> {
	const kept = boards.get(path);
	if (kept && Date.now() - kept.asked < KEEP_MS) return kept.board;
	const next = fetchBoard(path);
	const entry = { asked: Date.now(), board: kept?.board ?? next.then((board) => board ?? new Map()) };
	if (kept) void next.then((board) => { if (board) entry.board = Promise.resolve(board); });
	boards.set(path, entry);
	return entry.board;
}

/** How far off the schedule's start and ESPN's may be: the same two teams' next game is a day later, or the doubleheader's second. */
const SAME_GAME_MS = 8 * 60 * 60_000;

/** Which of these is the game: the one that starts nearest to it. (One known only to be on now: the one that is.) */
function nearest(game: LiveGame, played: Played[] = []): Played | undefined {
	const apart = (one: Played) => {
		// A guessed live game must not match ESPN's finished game and vanish from On now.
		if (game.guessed && one.state === 'post') return Infinity;
		return game.guessed && one.state === 'in' ? 0 : Math.abs((one.start || game.start) - game.start);
	};
	return played.filter((one) => apart(one) < SAME_GAME_MS).sort((a, b) => apart(a) - apart(b))[0];
}

/**
 * The games with their scores, for those with team pictures that started in the last day (one
 * scoreboard per league asked at most every 45 s). Waits at most `waitMs`.
 */
export async function withScores(games: LiveGame[], waitMs = 3000): Promise<LiveGame[]> {
	const now = Date.now();
	const leagueOf = (game: LiveGame) => (game.start <= now + 15 * 60_000 && game.start > now - 24 * 60 * 60_000 && game.art?.league) || '';
	const found = new Map<string, Board>();
	await atMost(waitMs, Promise.all([...new Set(games.map(leagueOf))].map(async (path) => path && found.set(path, await boardFor(path)))));
	return games.map((game) => {
		const board = found.get(leagueOf(game));
		if (!board) return game;
		const [a, b] = game.art!.teams;
		const entry = nearest(game, board.get(pairKey(a.name, b.name)));
		if (!entry) return game;
		const first = entry.names[0] === a.name ? 0 : 1;
		const score: GameScore = { a: entry.scores[first], b: entry.scores[1 - first], state: entry.state, detail: entry.detail };
		return { ...game, score };
	});
}
