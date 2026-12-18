/**
 * The whole list of what a source has, for one that publishes it in a few asks (NFB, ARTE): kept in
 * the library and made again behind the scenes once it's old. The old one is used meanwhile, so only
 * the very first time is there anything to wait for.
 */
import { getOrderCache, saveOrderCache } from '../db/queries';
import { noteNoAnswer, waitForListing } from '../noAnswer';

const MINUTE = 60_000;

export function keptList<Saved, Loaded>(options: {
	/** The source, as its notes in the log start. */
	name: string;
	/** Where the list is kept (watch_order_cache). Another number when what's kept changes shape. */
	key: string;
	/** How old it may get, in ms. */
	maxAge: number;
	/** Asks the source for all of it. Throws rather than answer with part of it. */
	make: () => Promise<Saved>;
	/** The kept list, ready to look names up in. */
	load: (saved: Saved) => Loaded;
}) {
	let loaded: { at: number; list: Loaded } | null = null;
	let making: Promise<void> | null = null;
	let failedAt = 0;

	async function remake() {
		const started = Date.now();
		const saved = await options.make();
		const at = Date.now();
		saveOrderCache(options.key, saved, at);
		loaded = { at, list: options.load(saved) };
		console.log(`[${options.name}] list made in ${Math.round((at - started) / 1000)} s`);
	}

	/** The list as it is now, or null before the first one; starts a new one when it's due. */
	function now(): Loaded | null {
		if (!loaded) {
			const kept = getOrderCache(options.key);
			if (kept?.value) loaded = { at: kept.at, list: options.load(kept.value as Saved) };
		}
		// After a failure: an hour with an old list to go on, 5 minutes with none.
		const rest = loaded ? 60 * MINUTE : 5 * MINUTE;
		if ((!loaded || Date.now() - loaded.at > options.maxAge) && !making && Date.now() - failedAt > rest) {
			making = remake()
				.catch((error) => {
					failedAt = Date.now();
					console.warn(`[${options.name}] could not list:`, error instanceof Error ? error.message : error);
				})
				.finally(() => (making = null));
		}
		return loaded?.list ?? null;
	}

	/** The list, waiting up to `wait` ms for the first one. */
	async function within(wait: number): Promise<Loaded | null> {
		const list = now();
		if (list) return list;
		if (making) await waitForListing(options.name, making, wait);
		if (!loaded) noteNoAnswer(options.name);
		return loaded ? (loaded as { list: Loaded }).list : null;
	}

	return { now, within };
}
