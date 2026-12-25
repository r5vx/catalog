/**
 * The same title and year, however it's written: "Re:ZERO -Starting Life in Another World-"
 * (2016) from AniList and from TMDB both give "title:rezerostartinglifeinanotherworld|2016".
 * Lets a search result count as in the library when it came from the other site.
 */
export const titleKey = (title: string, year?: number | string | null) =>
	`title:${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}|${year ?? ''}`;

type Listed = { source: string; sourceId: string; title: string; year?: number | string | null };

/** How a title that isn't from `source` itself is kept in `owned` (existingSourceKeysWithIds). */
export const copyKey = (source: string, title: string, year?: number | string | null) => `${source}|${titleKey(title, year)}`;

/**
 * Which one of the library's titles this is: by its number, else the other site's copy of it. (One from the same site with
 * another number is another title by that name: 2022 had two Pinocchios, and having one hid Add on the other.)
 */
export const ownedId = (owned: Record<string, number>, { source, sourceId, title, year }: Listed): number | undefined =>
	owned[`${source}:${sourceId}`] ?? (year ? owned[copyKey(source, title, year)] : undefined);
