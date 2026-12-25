export const mangaSources = { weebcentral: 'Weeb Central', mangadot: 'MangaDot', toonkotsu: 'Toonkotsu', atsumaru: 'Atsumaru' } as const;
export type MangaSource = keyof typeof mangaSources;
export type MangaTitle = {
	source: MangaSource;
	id: string;
	title: string;
	cover: string;
	year?: number;
	description?: string;
	longStrip?: boolean;
};
export type MangaChapter = { id: string; number: number | null; label: string; volume?: number; /** How many pages it has, where the site says. */ pages?: number; /** When it came out, where the site says. */ out?: string };
export type MangaPage = { url: string; width?: number; height?: number };

export const mangaGenres = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'] as const;
export const mangaTags = [
	// Popular fantasy, action & regression
	'Isekai', 'Dungeon', 'Reincarnation', 'Regression', 'Magic', 'Martial Arts', 'Wuxia', 'Cultivation',
	'Swordplay', 'Super Power', 'Urban Fantasy', 'Dark Fantasy', 'Mythology', 'Dragons', 'Demons',
	'Monsters', 'Vampire', 'Ghost', 'Zombie', 'Superhero', 'Kaiju',
	// Setting & tropes
	'School', 'Historical', 'Military', 'Crime', 'Detective', 'Assassins', 'Mafia', 'Delinquents',
	'Samurai', 'Ninja', 'Pirates', 'Post-Apocalyptic', 'Dystopian', 'Cyberpunk', 'Steampunk',
	'Space', 'Aliens', 'Virtual World', 'Video Games', 'Gambling', 'Food',
	// Story & tone
	'Survival', 'Revenge', 'Tragedy', 'Time Travel', 'Time Loop', 'Coming of Age', 'Gore',
	'Parody', 'Anti-Hero', 'Villainess', 'Love Triangle', 'Found Family', 'Office',
	// Sports
	'Boxing', 'Basketball', 'Football', 'Volleyball', 'Baseball',
	// Format & demographics
	'Full Color', 'Long Strip', 'Seinen', 'Shounen', 'Shoujo', 'Josei',
	"Boys' Love", 'Yuri'
] as const;
/** A tag's name on the page: AniList's own, except where it means something else here. */
export const mangaTagName = (tag: string) => ({ Football: 'Soccer', Space: 'Outer space' } as Record<string, string>)[tag] ?? tag;
export const mangaKinds = { JP: 'Manga', KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua' } as const;
export const mangaStatuses = { RELEASING: 'Ongoing', FINISHED: 'Completed', HIATUS: 'On hiatus', CANCELLED: 'Cancelled', NOT_YET_RELEASED: 'Upcoming' } as const;
export const mangaSorts = { popular: 'All-time popular', trending: 'Trending', latest: 'Newest releases', title: 'Title A–Z', rating: 'Highest rated' } as const;

export type MangaExternalLink = { site: string; url: string };
export type MangaRelatedCard = {
	id: number;
	title: string;
	year?: number;
	cover?: string;
	kind?: string;
	relation?: string;
	score?: number;
	chapters?: number;
};

export type MangaMetadata = {
	id: number; title: string; names: string[]; nativeTitle?: string; year?: number; endYear?: number;
	startDate?: string; endDate?: string;
	cover?: string; fallbackCover?: string; banner?: string;
	description?: string; genres: string[]; tags?: string[]; status?: string; kind?: string;
	country?: string; sourceMaterial?: string; score?: number; chapters?: number; volumes?: number;
	authors: string[]; artists?: string[];
	links?: MangaExternalLink[];
	related?: MangaRelatedCard[];
	recommendations?: MangaRelatedCard[];
	anime?: { id: number; title: string; year?: number };
};

export type MangaBrowseCard = {
	key: string; source: 'manga'; href: string; title: string; year?: number; kind: string;
	posterUrl?: string; fallback?: string; overview?: string; externalRating?: number;
};

export function useMangaCoverFallback(img: Pick<Element, 'getAttribute' | 'setAttribute'>, fallback?: string) {
	if (fallback && img.getAttribute('src') !== fallback) img.setAttribute('src', fallback);
}

export const mangaTitleKey = (title: string) => title.normalize('NFKC').toLowerCase()
	.replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function matchingMangaCopy(items: MangaTitle[], title: string, year?: number, edition?: string, meta?: MangaMetadata | null) {
	const name = mangaTitleKey(title);
	const names = new Set([name, ...(meta?.names.map(mangaTitleKey) ?? [])]);
	// Some sites (MangaDot) suffix every edition: "ONE-PUNCH MAN (VIZ Weekly)", "… (Tankobon)".
	const family = (value: string) => mangaTitleKey(value.replace(/\s*\([^()]*\)\s*$/, ''));
	const eligible = items.filter(copy => (names.has(mangaTitleKey(copy.title)) || names.has(family(copy.title))) && (!year || !copy.year || Math.abs(copy.year - year) <= 1));
	if (edition) return eligible.find(copy => copy.source + ':' + copy.id === edition);
	const exactYear = year ? eligible.filter(copy => copy.year === year) : [];
	const pool = exactYear.length ? exactYear : eligible;
	const exact = pool.filter(copy => mangaTitleKey(copy.title) === name);
	if (exact.length === 1) return exact[0];
	if (exact.length > 1) return undefined;
	if (pool.length === 1) return pool[0];
	// Only when there is no plain-title copy, take the first edition with the same base title.
	return pool.find(copy => family(copy.title) === name);
}

export function mangaHref(title: string, year?: number, source?: MangaSource, chapter?: string, edition?: string, metadata?: number) {
	const params = new URLSearchParams();
	if (year) params.set('year', String(year));
	if (source) params.set('source', source);
	if (chapter) params.set('chapter', chapter);
	if (edition) params.set('edition', edition);
	if (metadata) params.set('meta', String(metadata));
	return '/manga/' + encodeURIComponent(title) + (params.size ? '?' + params : '');
}

export const mangaChapterKey = (chapter: MangaChapter) =>
	chapter.number === null ? 'label:' + mangaTitleKey(chapter.label) : 'number:' + chapter.number;

/** A chapter's number as printed: two sites send 24.3 as 24.300000000000004 for some, which made it a chapter of its own. */
export const chapterNumber = (number: number) => Math.round(number * 1000) / 1000;

export function mangaChapterLabel(number: number | null, title?: string) {
	if (number === null) return title || 'Chapter';
	const label = 'Chapter ' + number;
	const name = title?.replace(/^(?:ch\.|chapter)\s*\d+(?:\.\d+)?(?:\s*[·:\-]\s*|\s+|$)/i, '').trim();
	return name && name !== label ? label + ' · ' + name : label;
}

/** Whether the newest chapter read is its last one (AniList counts them once a manga has ended). Being caught up isn't enough: more may come. */
export const readToTheEnd = (newest: { chapter: string; finished: number } | undefined, chapters?: number) =>
	Boolean(newest?.finished && chapters && newest.chapter.startsWith('number:') && Number(newest.chapter.slice(7)) >= chapters);

export function groupMangaTitles(results: MangaTitle[]) {
	const groups: MangaTitle[][] = [];
	for (const result of results) {
		const id = mangaTitleKey(result.title);
		const candidates = groups.filter(group => mangaTitleKey(group[0].title) === id &&
			!group.some(match => match.year && result.year && match.year !== result.year));
		if (candidates.some(group => group.some(match => match.source === result.source && match.id === result.id))) continue;
		if (candidates.length === 1 && !candidates[0].some(match => match.source === result.source))
			candidates[0].push(result);
		else groups.push([result]);
	}
	return groups;
}

export function matchingChapter(chapters: MangaChapter[], chapter: MangaChapter) {
	const matches = chapters.filter(candidate => chapter.number !== null
		? candidate.number === chapter.number
		: candidate.number === null && mangaTitleKey(candidate.label) === mangaTitleKey(chapter.label));
	return matches.length === 1 ? matches[0] : undefined;
}
