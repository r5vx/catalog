import { releaseParts } from '$lib/release';
import { hasStatus, isWatched } from '$lib/constants';
import { error, json } from '@sveltejs/kit';
import { tvLibrary } from '$lib/server/db/queries';
import { withNextAir } from '$lib/server/nextAirs';
import { continueWatchingWithPosters } from '$lib/server/continueWatching';
import { browseShelves } from '$lib/server/metadata';
import { rokuSay } from '$lib/server/rokuWords';
import { continueTitleLink } from '$lib/server/tvLinks';
import { browseFor } from '$lib/server/tvBrowse';
import { contentVisibility } from '$lib/server/contentVisibility';
import { bigPicture, fromContinue, fromLibrary, fromResult, menuOf, type Tile, type TileRow } from '$lib/tv/tiles';
import type { RequestHandler } from './$types';

/**
 * The Roku's screens of posters, row for row what the Fire TV shows (built by the same
 * src/lib/tv/tiles.ts): ?screen=home, movies, tv, anime, or library (&status=). Each tile says
 * where OK goes (`href`: a title's page, or the player), what the banner says about it, and
 * what the remote's menu button offers (`menu`). The rows that take a moment (trending) are
 * waited for a few seconds, then left out.
 */
export const GET: RequestHandler = async ({ url }) => {
	const screen = url.searchParams.get('screen') ?? 'home';
	const { hideAnime } = contentVisibility();
	let rows: TileRow[] = [];
	let later: Promise<TileRow[]> = Promise.resolve([]);
	let wait = 6000;

	if (screen === 'home') {
		const library = withNextAir(tvLibrary()).filter((item) => !(hideAnime && item.category === 'anime'));
		// (Live channels and games have no Roku player yet: they stay off the Roku's row, and don't
		// take up the 20 places of the row either.)
		const continuing = await continueWatchingWithPosters({ hideAnime, includeLive: false });
		const links = await Promise.all(continuing.map(continueTitleLink));
		const overviewOf = (title: string) => library.find((item) => item.title.toLowerCase() === title.toLowerCase())?.overview ?? null;
		rows = [
			{ label: 'Continue Watching', tiles: continuing.map((item, i) => {
				const tile = fromContinue({ ...item, link: links[i] }, overviewOf(item.title));
				if (item.type === 'tv' && !item.needsRelease && tile.href.startsWith('/watch?')) {
					const url = new URL(tile.href, 'http://catalog');
					const link = links[i];
					if (link?.source === 'tmdb') url.searchParams.set('tmdb', link.id);
					if (item.releaseYear) url.searchParams.set('year', item.releaseYear);
					tile.href = url.pathname + url.search;
				}
				return tile;
			}) },
			{ label: 'Watching', tiles: library.filter((item) => item.status === 'watching').map(fromLibrary) },
			{ label: 'Want to watch', tiles: library.filter((item) => item.status === 'planned').map(fromLibrary) },
			{ label: 'Watch again', tiles: library.filter((item) => isWatched(item.status)).slice(0, 40).map(fromLibrary) }
		];
		later = browseShelves()
			.then((shelves) => shelves.filter((shelf) => !(hideAnime && shelf.key === 'anime')).map((shelf) => ({ label: shelf.label, tiles: shelf.results.map(fromResult) })))
			.catch(() => []);
	} else if (screen === 'library') {
		const status = url.searchParams.get('status') ?? '';
		const library = withNextAir(tvLibrary()).filter((item) => !(hideAnime && item.category === 'anime'));
		rows = [{ label: '', tiles: library.filter((item) => hasStatus(item, status)).map(fromLibrary) }];
	} else {
		const found = browseFor(screen);
		if (!found) return error(404, 'Nothing here.');
		rows = [
			{ label: 'Watching', tiles: found.library.filter((item) => item.status === 'watching').map(fromLibrary) },
			{ label: 'Want to watch', tiles: found.library.filter((item) => item.status === 'planned').map(fromLibrary) },
			{ label: 'Watched', tiles: found.library.filter((item) => isWatched(item.status)).map(fromLibrary) }
		];
		later = found.shelves.then((shelves) => shelves.map((shelf) => ({ label: shelf.label, tiles: shelf.results.map(fromResult) })));
		wait = 15000;
	}
	const more = await Promise.race([later, new Promise<TileRow[]>((resolve) => setTimeout(() => resolve([]), wait))]);
	// The banner's picture, at a size fit for half a TV; where OK goes; what * offers.
	const say = await rokuSay();
	const withBig = (tile: Tile) => ({
		...tile,
		meta: say(tile.meta),
		note: tile.note && say(tile.note),
		big: bigPicture(tile.poster),
		go: goOf(tile.href),
		actions: tile.menu ? menuOf(tile.menu).map((one) => ({ ...one, label: say(one.label) })) : [],
		warm: warmOf(tile)
	});
	return json({
		rows: [...rows, ...more].filter((row) => row.tiles.length).map((row) => ({ label: say(row.label), tiles: row.tiles.slice(0, screen === 'library' ? 1000 : 120).map(withBig) }))
	});
};

/** Where a tile's OK goes, from its Fire TV address: a title's page, a replay, or the player. */
function goOf(href: string) {
	if (href.startsWith('/watch?replay=')) {
		const q = new URL(href, 'http://catalog').searchParams;
		return { place: 'replay', replay: q.get('replay') ?? '', label: q.get('name') ?? '' };
	}
	if (href.startsWith('/tv/title/')) {
		const [, , , source, id] = href.split('/');
		return { place: 'title', source, sourceId: decodeURIComponent(id) };
	}
	const q = new URL(href, 'http://catalog').searchParams;
	if (href.startsWith('/tv/search?')) return { place: 'search', query: q.get('q') ?? '' };
	return {
		place: 'play', title: q.get('title') ?? '', type: q.get('type') ?? 'movie',
		year: q.get('year') ?? '', tmdb: q.get('tmdb') ?? '',
		season: Number(q.get('resume_s') ?? 0), episode: Number(q.get('resume_e') ?? 0)
	};
}

/**
 * A Continue Watching tile's video, started in the background while it's highlighted (as the
 * Fire TV does: /api/watch/resolve?warm=1), so pressing Play is near-instant.
 */
function warmOf(tile: Tile) {
	if (tile.menu?.kind !== 'continue' || tile.href.startsWith('/tv/search?') || tile.menu.type === 'replay') return null;
	const at = /S(\d+)E(\d+)/.exec(tile.note ?? '');
	const { title, type, link } = tile.menu;
	const year = new URL(tile.href, 'http://catalog').searchParams.get('year') || releaseParts(title).year;
	const tmdb = link?.source === 'tmdb' ? link.id : '';
	return { title, type, year, tmdb, season: Number(at?.[1] ?? 0), episode: Number(at?.[2] ?? 0) };
}
