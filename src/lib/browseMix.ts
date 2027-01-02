/**
 * How Browse's Everything tab mixes its shelves (src/routes/browse/+page.svelte).
 *
 * Films, TV and anime alternate evenly, but manga is a smaller part of Everything: one manga title
 * after every three rounds of the other shelves (one in ten when all three are there), instead of
 * taking an equal share. The shelves are deduplicated before they get here.
 */
export const MANGA_ROUNDS = 3;

export const isMangaShelf = (key: string) => key === 'manga' || key === 'comics';

export type MixShelf<T> = {
	key: string;
	items: T[];
	/** Still has more pages to come (an ended shelf doesn't cap the other shelves). */
	active?: boolean;
};

export function mixShelfPools<T>(pools: MixShelf<T>[]): T[] {
	const main = pools.filter((p) => !isMangaShelf(p.key) && p.items.length > 0);
	const manga = pools.filter((p) => isMangaShelf(p.key)).flatMap((p) => p.items);
	const active = main.filter((p) => p.active !== false);
	// Cap at the shortest active shelf so a denser shelf (e.g. Anime returning ~2x items a page)
	// never dumps an unbroken wall at the bottom before the others load their next pages.
	const limit = active.length
		? Math.min(...active.map((p) => p.items.length))
		: Math.max(0, ...main.map((p) => p.items.length));
	if (limit <= 0) return [];
	const mixed: T[] = [];
	let nextManga = 0;
	for (let round = 0; round < limit; round++) {
		for (const shelf of main) if (round < shelf.items.length) mixed.push(shelf.items[round]);
		// Every MANGA_ROUNDS rounds of the other shelves, one manga title (when there is one).
		if ((round + 1) % MANGA_ROUNDS === 0 && nextManga < manga.length) mixed.push(manga[nextManga++]);
	}
	return mixed;
}
