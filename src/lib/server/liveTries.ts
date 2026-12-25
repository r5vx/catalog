/**
 * What came of asking for Live TV's channels: the last tries, for /api/diagnostics, and whether a
 * channel played when it was last picked. The Channels list says so, so one that isn't on doesn't
 * just load forever when it's picked again (NBC USA with nothing on, 2026-11-15).
 */
import { orderCacheSince, saveOrderCache } from './db/queries';

const MINUTE = 60_000;

const tries: { at: string; channel: number; server: string; result: string }[] = [];
const last = new Map<number, { result: string; at: number }>();

export const recentLiveTries = () => tries;

/** `result`: "played", or why it didn't. */
export function noteLiveTry(channel: number, server: string, result: string) {
	// A playing channel's playlist is asked for every few seconds: only news, or once in five minutes.
	const before = last.get(channel);
	if (before?.result === result && Date.now() - before.at < 5 * MINUTE) return;
	last.set(channel, { result, at: Date.now() });
	tries.push({ at: new Date().toISOString(), channel, server, result });
	if (tries.length > 30) tries.shift();
	try {
		saveOrderCache(`live-try|${channel}`, result === 'played', Date.now());
	} catch {}
}

/** Channels that played within the last hour, or didn't within the last half (they come and go). */
export function triedLately(): Map<number, { ok: boolean; minutesAgo: number }> {
	const now = Date.now();
	return new Map(
		orderCacheSince('live-try|', now - 60 * MINUTE)
			.map(({ key, value, at }) => [Number(key.split('|')[1]), { ok: value === true, minutesAgo: Math.floor((now - at) / MINUTE) }] as const)
			.filter(([, { ok, minutesAgo }]) => ok || minutesAgo < 30)
	);
}
