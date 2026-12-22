/**
 * The games' scores, per profile (the leaderboard on the Games page shows each person's own).
 *
 * Best streaks are kept by board: one board per game, mode and level, so a multiple-choice streak
 * never sits beside a typed one (owner, 2026-12-04):
 *   anisong|<level>|<choice|typed>      Anisong
 *   catasong|<genre>|<choice|typed>     Catasong Endless
 *   catasong-day|<genre>|<choice|typed> Catasong's daily song (days in a row)
 *   freeze|<level>                      Freeze Frame Endless
 *   freeze-day                          Freeze Frame's daily film (days in a row)
 * A streak belongs to the mode it was played in: a round played the other way starts a new one.
 *
 * Kept in settings: `gameBests` ({"0": {"anisong|easy|choice": 7}}) and `gamesByProfile` (each
 * profile's daily-game state, which used to be shared by every profile: catasongToday,
 * catasongStats, movieToday, movieStats). A new best is sent to the meeting point (worker
 * PUT /v1/games) for the friends' leaderboard, a few seconds later.
 *
 * Every streak was reset once on 2026-12-04 (setting `gamesReset`): multiple choice used to be
 * nearly impossible to lose, so the old bests meant little. Days played and won were kept.
 */
import { readSettings, updateSettings } from './settings';
import { currentProfile } from './profile';
import { cloud, onlineConnected } from './online';
import { friendsOnLeaderboard, isShared, type Player } from '../gameHighScores';

export type Mode = 'choice' | 'typed';
export const isMode = (value: unknown): value is Mode => value === 'choice' || value === 'typed';

type Bests = Record<string, number>;
type MineName = 'catasongToday' | 'catasongStats' | 'movieToday' | 'movieStats' | 'animeToday';

function readJson<T>(text: string | undefined, fallback: T): T {
	try {
		const value = text ? JSON.parse(text) : fallback;
		return value && typeof value === 'object' ? (value as T) : fallback;
	} catch {
		return fallback;
	}
}

/* ------------------------------------------------------------------ the one-time reset */

const RESET = '2026-12-04';
let resetDone = false;

function resetOnce(): void {
	if (resetDone) return;
	const settings = readSettings();
	if (settings.gamesReset === RESET) {
		resetDone = true;
		return;
	}
	// What the computer kept for everyone goes to the owner's profile, without its streaks.
	const zeroed = (text: string | undefined, many: boolean) => {
		const value = readJson<Record<string, Record<string, unknown>> | Record<string, unknown> | null>(text, null);
		if (!value) return undefined;
		if (!many) return JSON.stringify({ ...value, streak: 0, best: 0 });
		return JSON.stringify(Object.fromEntries(Object.entries(value).map(([key, stats]) => [key, { ...(stats as Record<string, unknown>), streak: 0, best: 0 }])));
	};
	const owner: Partial<Record<MineName, string>> = {};
	if (settings.catasongToday) owner.catasongToday = settings.catasongToday;
	if (settings.movieToday) owner.movieToday = settings.movieToday;
	const catasongStats = zeroed(settings.catasongStats, true);
	if (catasongStats) owner.catasongStats = catasongStats;
	const movieStats = zeroed(settings.movieStats, false);
	if (movieStats) owner.movieStats = movieStats;
	const store = readJson<Record<string, Partial<Record<MineName, string>>>>(settings.gamesByProfile, {});
	store['0'] = { ...owner, ...store['0'] };
	updateSettings({
		gamesByProfile: JSON.stringify(store),
		gameBests: undefined,
		catasongAnimeBest: undefined,
		catasongEndlessBest: undefined,
		movieEndlessBest: undefined,
		catasongToday: undefined,
		catasongStats: undefined,
		movieToday: undefined,
		movieStats: undefined,
		gamesReset: RESET
	});
	resetDone = true;
}

/* ------------------------------------------------------------------ each profile's daily games */

/** This profile's kept value (JSON text) for one of the daily games. */
export function mine(name: MineName): string | undefined {
	resetOnce();
	return readJson<Record<string, Partial<Record<MineName, string>>>>(readSettings().gamesByProfile, {})[String(currentProfile())]?.[name];
}

export function setMine(patch: Partial<Record<MineName, string>>): void {
	resetOnce();
	const store = readJson<Record<string, Partial<Record<MineName, string>>>>(readSettings().gamesByProfile, {});
	const profile = String(currentProfile());
	store[profile] = { ...store[profile], ...patch };
	updateSettings({ gamesByProfile: JSON.stringify(store) });
}

/* ------------------------------------------------------------------ best streaks */

/**
 * Endless streaks going now, by "<profile>|<game>|<level or genre>": how many in a row, and the
 * way they were played. In memory only, as before: a restart starts them again.
 */
export const currentStreaks = new Map<string, { n: number; mode: Mode }>();

function allBests(): Record<string, Bests> {
	resetOnce();
	return readJson<Record<string, Bests>>(readSettings().gameBests, {});
}

/** Every board's best for this profile (or the one given). */
export function myBests(profile = currentProfile()): Bests {
	return { ...allBests()[String(profile)] };
}

export function bestOf(board: string): number {
	return myBests()[board] ?? 0;
}

/** Bests whose board starts with `prefix` ("anisong|"), without it: {"easy|choice": 7}. */
export function bestsUnder(prefix: string): Bests {
	return Object.fromEntries(
		Object.entries(myBests())
			.filter(([board]) => board.startsWith(prefix))
			.map(([board, best]) => [board.slice(prefix.length), best])
	);
}

/** A streak reached on a board: kept when it beats the best. Returns the best. */
export function noteBest(board: string, streak: number): number {
	const profile = currentProfile();
	const all = allBests();
	const mineNow = all[String(profile)] ?? {};
	const best = mineNow[board] ?? 0;
	if (!Number.isFinite(streak) || streak <= best) return best;
	all[String(profile)] = { ...mineNow, [board]: Math.floor(streak) };
	updateSettings({ gameBests: JSON.stringify(all) });
	sendSoon(profile);
	return Math.floor(streak);
}

/* ------------------------------------------------------------------ to friends */

const waiting = new Map<number, ReturnType<typeof setTimeout>>();
/** What was last sent for each profile, so the same bests aren't sent twice. */
const sent = new Map<number, string>();

function sendSoon(profile: number): void {
	if (!onlineConnected()) return;
	clearTimeout(waiting.get(profile));
	waiting.set(
		profile,
		setTimeout(() => {
			waiting.delete(profile);
			void sendBests(profile);
		}, 5000)
	);
}

/** Sends this profile's bests to the meeting point when they changed since last time. */
export async function sendBests(profile: number): Promise<void> {
	if (!onlineConnected()) return;
	const bests = Object.fromEntries(Object.entries(myBests(profile)).filter(([board]) => isShared(board)));
	const text = JSON.stringify(bests);
	if (sent.get(profile) === text) return;
	const answer = await cloud('/v1/games', { method: 'PUT', profile, body: { bests } });
	if (answer.ok) sent.set(profile, text);
}

/**
 * The friends leaderboard: this profile's own bests (always, from this computer) and the bests of
 * accepted Catalog friends from the meeting point. It deliberately never returns global rankings.
 * `online` false when this Catalog isn't online (only the person's own then).
 */
export async function leaderboard(): Promise<{ online: boolean; me: Player | null; friends: Player[]; error: string }> {
	const profile = currentProfile();
	const own = myBests(profile);
	if (!onlineConnected()) return { online: false, me: null, friends: [], error: '' };
	clearTimeout(waiting.get(profile));
	await sendBests(profile);
	const [answer, friendships] = await Promise.all([
		cloud<{ me?: Player; friends?: Player[] }>('/v1/games', { profile }),
		cloud<{ friends?: { id: string }[] }>('/v1/friends', { profile })
	]);
	if (!answer.ok || !answer.data) return { online: true, me: null, friends: [], error: answer.status === 404 ? 'old-server' : answer.error };
	// Fail closed: an older meeting point's /v1/games answer lists every account, so only IDs the
	// accepted friends list confirms may be shown here. The updated Worker enforces this too.
	if (!friendships.ok || !friendships.data || !Array.isArray(friendships.data.friends)) {
		return { online: true, me: null, friends: [], error: friendships.error || 'friends unavailable' };
	}
	const me = answer.data.me ? { ...answer.data.me, bests: own, me: true } : null;
	return { online: true, me, friends: friendsOnLeaderboard(answer.data.friends ?? [], friendships.data.friends), error: '' };
}
