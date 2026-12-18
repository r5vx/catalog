import { watchTypeOf } from '$lib/watchType';
import { whenText } from '$lib/airs';
/**
 * Everything a TV screen shows as a poster, in one shape: where OK goes, and what the banner
 * above the rows says about it while it's highlighted.
 */
export type Tile = {
	key: string;
	href: string;
	title: string;
	poster: string | null;
	/** Under the name in the banner: "2016 · Anime". */
	meta: string;
	overview: string | null;
	/** Small text over the poster: "S2E6". */
	note?: string | null;
	/** The note stands out: a new episode is out ("New · S27E5"). */
	noteNew?: boolean;
	progress?: number | null;
	/** What the remote's menu button offers for it (src/lib/tv/TvMenu.svelte). */
	menu?: TileMenu;
};

/** Which kind of poster it is, and what's needed to act on it from its menu. */
export type TileMenu =
	| { kind: 'continue'; title: string; type: string; entryId: number | null; link: { source: string; id: string } | null; newEpisode?: boolean }
	| { kind: 'library'; id: number; status: string }
	| { kind: 'result'; source: string; sourceId: string };

export type TileRow = { label: string; tiles: Tile[] };

/**
 * A poster at a size fit for filling half a TV: the library keeps small ones (TMDB's 342 or 500
 * pixels wide, AniList's "large", 230 wide), which looked blurry blown up behind the banner.
 */
export function bigPicture(url: string | null): string | null {
	if (!url) return url;
	return url
		.replace(/(image\.tmdb\.org\/t\/p\/)w\d+\//, '$1w780/')
		// (large, not extraLarge: AniList has no extraLarge for some covers, e.g. Chainsaw Man's, and the TV showed a broken picture.)
		.replace(/\/cover\/(small|medium)\//, '/cover/large/');
}

/** A title's own TV page. */
export const titleHref = (source: string, sourceId: string) => `/tv/title/${source}/${encodeURIComponent(sourceId)}`;

/** Straight into the player, picking up where it was left. */
/** `over`: from the episode's (or film's) start, not where it was left. */
export function playHref(title: string, type: string, year?: number | string | null, season?: number, episode?: number, over = false, tmdb?: string) {
	const params = new URLSearchParams({ title, type, auto: '1' });
	if (over) params.set('over', '1');
	if (year) params.set('year', String(year));
	if (tmdb) params.set('tmdb', tmdb);
	if (type === 'tv' && season !== undefined && season >= 0 && episode) {
		params.set('resume_s', String(season));
		params.set('resume_e', String(episode));
	}
	return `/watch?${params}`;
}

export type LibraryCardItem = {
	id: number;
	title: string;
	year: number | null;
	posterUrl: string | null;
	source: string;
	sourceId: string | null;
	category: string;
	lastSeason: number | null;
	lastEpisode: number | null;
	status: string;
	/** A caught-up show's next episode, when announced (nextAirs.ts). */
	nextAir?: { date: string } | null;
};

type LibraryItem = LibraryCardItem & { overview: string | null; categoryName: string };

const STATUS_WORDS: Record<string, string> = {
	watching: 'Watching',
	completed: 'Watched',
	planned: 'Want to watch',
	paused: 'On hold',
	dropped: 'Dropped'
};

const reachedIn = (item: LibraryCardItem) => item.lastSeason && item.lastEpisode ? `S${item.lastSeason}E${item.lastEpisode}` : null;

export function fromLibraryCard(item: LibraryCardItem) {
	return {
		key: `lib-${item.id}`,
		// Its own page when Catalog knows where it's from; otherwise straight to playing it.
		href:
			item.source !== 'manual' && item.sourceId
				? titleHref(item.source, item.sourceId)
				: playHref(item.title, watchTypeOf({ categorySlug: item.category, sourceId: item.sourceId }), item.year),
		title: item.title,
		poster: item.posterUrl,
		note: item.nextAir ? `New ep ${whenText(item.nextAir.date)}` : item.status === 'watching' ? reachedIn(item) : null,
		menu: { kind: 'library' as const, id: item.id, status: item.status }
	};
}

export function fromLibrary(item: LibraryItem): Tile {
	return {
		...fromLibraryCard(item),
		meta: [item.year, item.categoryName, STATUS_WORDS[item.status], reachedIn(item)].filter(Boolean).join(' · '),
		overview: item.overview
	};
}

type Result = {
	key: string;
	source: string;
	sourceId: string;
	title: string;
	year: number | null;
	posterUrl: string | null;
	overview: string | null;
	kind: string;
};

export function fromResult(result: Result): Tile {
	return {
		key: result.key,
		href: titleHref(result.source, result.sourceId),
		title: result.title,
		poster: result.posterUrl,
		meta: [result.year, result.kind].filter(Boolean).join(' · '),
		overview: result.overview,
		menu: { kind: 'result', source: result.source, sourceId: result.sourceId }
	};
}

type Continuing = {
	needsRelease?: boolean;
	title: string;
	type: string;
	season: number;
	episode: number;
	currentTime: number;
	duration: number;
	posterUrl: string | null;
	/** The library entry it belongs to, if any. */
	entryId?: number | null;
	/** Its own page, when it's known which title it is. */
	link?: { source: string; id: string } | null;
	/** A new episode is out (season/episode are its), not yet dismissed. */
	newEpisode?: boolean;
	/** Where it opens, when not the usual player address (a sports replay). */
	href?: string;
	releaseYear?: string;
};

export function fromContinue(item: Continuing, overview: string | null = null): Tile {
	const episode = item.type === 'tv' && item.season ? `S${item.season}E${item.episode}` : null;
	const left = item.duration > 0 ? Math.max(0, Math.round((item.duration - item.currentTime) / 60)) : null;
	const fresh = Boolean(item.newEpisode && episode);
	return {
		key: `cw-${item.type}-${item.title}`,
		href: item.needsRelease ? `/tv/search?q=${encodeURIComponent(item.title)}` : item.href ?? (item.link ? titleHref(item.link.source, item.link.id) : playHref(item.title, item.type, item.releaseYear, item.season, item.episode)),
		title: item.title,
		poster: item.posterUrl,
		meta: item.needsRelease ? 'Choose release' : fresh
			? `New episode · ${episode}`
			: [episode, left !== null && left > 0 ? `${left} min left` : null].filter(Boolean).join(' · ') || 'Continue watching',
		overview,
		note: fresh ? `New · ${episode}` : episode,
		noteNew: fresh,
		progress: item.duration > 0 ? item.currentTime / item.duration : null,
		menu: { kind: 'continue', title: item.title, type: item.type, entryId: item.entryId ?? null, link: item.link ?? null, newEpisode: fresh }
	};
}
