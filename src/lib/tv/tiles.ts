import { watchTypeOf } from '$lib/watchType';
import { whenText } from '$lib/airs';
import { statusLabel } from '$lib/constants';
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
	| ({ kind: 'continue'; newEpisode?: boolean } & Started)
	| { kind: 'library'; id: number; status: string }
	| { kind: 'result'; source: string; sourceId: string };

/** Something from Continue watching. `link` is its own page, when it's known which title it is; `entryId` its number in the library. */
type Started = {
	title: string;
	type: string;
	releaseYear?: string;
	posterUrl?: string | null;
	entryId: number | null;
	link: { source: string; id: string } | null;
	needsRelease?: boolean;
	liveKey?: string;
};

/** Something asked of the computer. */
type Call = { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: object };

/** Off Continue watching only: deleting its places here once wiped every episode's green tick for the show. */
export const offContinue = ({ title, type, liveKey }: { title: string; type: string; liveKey?: string }): Call => ({
	method: 'DELETE',
	path: `/api/watch/progress?title=${encodeURIComponent(title)}&type=${type}&hide=1${type === 'live' && liveKey ? `&live=${encodeURIComponent(liveKey)}` : ''}`
});

/** Completed: one that isn't in the library yet goes into it, by its own page's number, else by its name. */
export function completeStarted({ title, type, releaseYear, posterUrl = null, entryId, link }: Started): Call {
	if (entryId) return { method: 'PATCH', path: '/api/entries', body: { id: entryId, action: 'complete' } };
	if (link) return { method: 'POST', path: '/api/add', body: { source: link.source, sourceId: link.id, status: 'completed' } };
	const result = { source: 'tmdb', sourceId: '', title, year: Number(releaseYear) || null, posterUrl, categorySlug: type === 'movie' ? 'movies' : 'tv' };
	return { method: 'POST', path: '/api/entries', body: { result, status: 'completed' } };
}

/** (Not for a sports replay or a live channel, or a name with no release picked.) */
export const canComplete = (item: { type: string; needsRelease?: boolean }) => item.type !== 'replay' && item.type !== 'live' && !item.needsRelease;

/** What the remote's menu button offers on a poster, on the Fire TV (TvMenu.svelte) and the Roku: each line's calls are made one after another. */
export function menuOf(what: TileMenu): { label: string; calls: Call[] }[] {
	const add = (source: string, sourceId: string, status: string): Call => ({ method: 'POST', path: '/api/add', body: { source, sourceId, status } });
	if (what.kind === 'continue') {
		return [
			...(what.newEpisode ? [{ label: 'Dismiss new episode', calls: [{ method: 'POST' as const, path: '/api/watch/caught-up', body: { title: what.title, dismiss: true } }] }] : []),
			// (A show is done with, not just this episode.)
			...(canComplete(what) ? [{ label: what.type === 'tv' ? 'Mark completed' : 'Mark as watched', calls: [completeStarted(what), offContinue(what)] }] : []),
			{ label: 'Remove from Continue watching', calls: [offContinue(what)] }
		];
	}
	if (what.kind === 'library') {
		return [
			...(what.status !== 'completed' ? [{ label: 'Mark as watched', calls: [{ method: 'PATCH' as const, path: '/api/entries', body: { id: what.id, action: 'complete' } }] }] : []),
			{ label: 'Remove from library', calls: [{ method: 'DELETE', path: '/api/entries', body: { id: what.id } }] }
		];
	}
	return [
		{ label: 'Add to Want to watch', calls: [add(what.source, what.sourceId, 'planned')] },
		{ label: 'Mark as watched', calls: [add(what.source, what.sourceId, 'completed')] }
	];
}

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

/** Straight into the player, picking up where it was left. `over`: from the episode's (or film's) start instead. */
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

/** Where a Continue Watching card opens: at its episode, or the next one there is when that was seen to the end (the computer picks it). */
export const resumeHref = (item: { title: string; type: string; season: number; episode: number; done?: boolean; href?: string; releaseYear?: string }) =>
	item.href ?? playHref(item.title, item.type, item.releaseYear, item.season, item.done ? 0 : item.episode);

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
		meta: [item.year, item.categoryName, item.status === 'completed' ? 'Watched' : statusLabel(item.status), reachedIn(item)].filter(Boolean).join(' · '),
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
	/** Seen to the end: it opens on the next one. */
	done?: boolean;
	/** Where it opens, when not the usual player address (a sports replay). */
	href?: string;
	releaseYear?: string;
	liveKey?: string;
};

export function fromContinue(item: Continuing, overview: string | null = null): Tile {
	const live = item.type === 'live';
	const episode = item.type === 'tv' && item.season ? `S${item.season}E${item.episode}` : null;
	const left = item.done ? 'Watched' : item.duration - item.currentTime >= 30 ? `${Math.round((item.duration - item.currentTime) / 60)} min left` : null;
	const fresh = Boolean(item.newEpisode && episode);
	return {
		key: `cw-${item.type}-${item.liveKey ?? item.title}`,
		href: item.needsRelease ? `/tv/search?q=${encodeURIComponent(item.title)}` : item.link && !item.href ? titleHref(item.link.source, item.link.id) : resumeHref(item),
		title: item.title,
		poster: item.posterUrl,
		meta: live ? 'Live TV' : item.needsRelease ? 'Choose release' : fresh
			? `New episode · ${episode}`
			: [episode, left].filter(Boolean).join(' · ') || 'Continue watching',
		overview,
		note: fresh ? `New · ${episode}` : episode,
		noteNew: fresh,
		progress: !live && item.duration > 0 ? item.currentTime / item.duration : null,
		menu: { kind: 'continue', title: item.title, type: item.type, releaseYear: item.releaseYear, posterUrl: item.posterUrl, entryId: item.entryId ?? null, link: item.link ?? null, needsRelease: item.needsRelease, liveKey: item.liveKey, newEpisode: fresh }
	};
}
