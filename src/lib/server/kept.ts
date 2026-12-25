import { getOrderCache, saveOrderCache } from './db/queries';

const HOUR = 60 * 60 * 1000;
/** Answers remembered in memory for `ms` (the 96 newest); one that failed is asked for again. */
export function remembered<T>(ask: (key: string) => Promise<T>, ms: number): (key: string) => Promise<T> {
	const answers = new Map<string, { until: number; pending: Promise<T> }>();
	return (key) => {
		const known = answers.get(key);
		if (known && known.until > Date.now()) return known.pending;
		if (answers.size >= 96) answers.delete(answers.keys().next().value!);
		const pending = ask(key).catch((problem) => {
			if (answers.get(key)?.pending === pending) answers.delete(key);
			throw problem;
		});
		answers.set(key, { until: Date.now() + ms, pending });
		return pending;
	};
}

/** Asked for now: a second one wanting the same waits for it instead of asking too. */
const asking = new Map<string, Promise<unknown>>();

/**
 * A kept answer, or a new one (kept `hours`); a failed ask (null) isn't kept.
 *
 * `behind`: an older one, up to that many hours, is given at once and asked for again behind it, so
 * the first Home of the day doesn't wait. `stale: false`: an old one is never given, even when
 * asking again failed.
 */
export async function kept<T>(
	key: string,
	hours: number,
	make: () => Promise<T | null>,
	canKeep = (_value: T) => true,
	options: { stale?: boolean; behind?: number } = {}
): Promise<T | null> {
	const hit = getOrderCache(key);
	const age = hit ? Date.now() - hit.at : Infinity;
	if (hit && age < hours * HOUR) return hit.value as T;
	let work = asking.get(key) as Promise<T | null> | undefined;
	if (!work) {
		work = make()
			.catch(() => null)
			.then((value) => {
				if (value !== null && canKeep(value)) saveOrderCache(key, value, Date.now());
				return value;
			})
			.finally(() => asking.delete(key));
		asking.set(key, work);
	}
	if (hit && age < (options.behind ?? 0) * HOUR) return hit.value as T;
	return (await work) ?? (options.stale === false ? null : ((hit?.value as T) ?? null));
}
