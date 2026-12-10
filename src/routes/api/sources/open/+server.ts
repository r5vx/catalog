import { redirect } from '@sveltejs/kit';
import { ALL_SOURCES } from '$lib/sourceList';
import { searchTmdb } from '$lib/server/metadata/tmdb';
import { searchKaa } from '$lib/server/sources/kickassanime';
import type { RequestHandler } from './$types';

/**
 * Redirects to the exact movie/episode page on an external streaming source site
 * when the user clicks a source pill under a title's name.
 */
export const GET: RequestHandler = async ({ url }) => {
	const sourceName = (url.searchParams.get('source') ?? '').trim();
	const title = (url.searchParams.get('title') ?? '').trim();
	const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
	const year = Number(url.searchParams.get('year')) || undefined;
	const season = Math.max(1, Number(url.searchParams.get('season')) || 1);
	const episode = Math.max(1, Number(url.searchParams.get('episode')) || 1);
	let tmdbId = (url.searchParams.get('tmdb') ?? '').replace(/^(movie|tv):/, '');

	const info = ALL_SOURCES.find((s) => s.name.toLowerCase() === sourceName.toLowerCase());
	const domain = info?.domain ?? '';
	const key = sourceName.toLowerCase();

	if (!tmdbId && title && ['vidfast', 'rive', 'vixsrc', 'movy', '7movies'].includes(key)) {
		const hits = await searchTmdb(title).catch(() => []);
		const wantKind = type === 'tv' ? 'tv:' : 'movie:';
		const best =
			hits.find((h) => h.sourceId.startsWith(wantKind) && (!year || h.year === year)) ??
			hits.find((h) => h.sourceId.startsWith(wantKind)) ??
			hits[0];
		if (best) tmdbId = best.sourceId.replace(/^(movie|tv):/, '');
	}

	const q = encodeURIComponent(title);
	let target = domain ? `https://${domain}` : '/';

	if (key === 'kickassanime') {
		const hits = title ? await searchKaa(title).catch(() => []) : [];
		const want = title.toLowerCase();
		const best = hits.find((h) => h.en?.toLowerCase() === want || h.name?.toLowerCase() === want) ?? hits[0];
		target = best?.slug
			? `https://kaa.lt/${best.slug}/ep-${episode}`
			: `https://kaa.lt/search?q=${q}`;
	} else if (key === 'hianime') {
		target = `https://hianime.to/search?keyword=${q}`;
	} else if (key === 'allanime') {
		target = `https://allmanga.to/search-anime?cty=ALL&query=${q}`;
	} else if (key === 'anipm') {
		target = `https://ani.pm/search?q=${q}`;
	} else if (key === 'animesuge') {
		target = `https://animesuge.bz/filter?keyword=${q}`;
	} else if (key === 'showbox') {
		target = `https://www.showbox.media/search?keyword=${q}`;
	} else if (key === 'vidfast' && tmdbId) {
		target = type === 'tv' ? `https://vidfast.pro/tv/${tmdbId}/${season}/${episode}` : `https://vidfast.pro/movie/${tmdbId}`;
	} else if (key === 'rive' && tmdbId) {
		target = type === 'tv'
			? `https://rivestream.org/watch?type=tv&id=${tmdbId}&season=${season}&episode=${episode}`
			: `https://rivestream.org/watch?type=movie&id=${tmdbId}`;
	} else if (key === 'vixsrc' && tmdbId) {
		target = type === 'tv' ? `https://vixsrc.to/tv/${tmdbId}/${season}/${episode}` : `https://vixsrc.to/movie/${tmdbId}`;
	} else if (key === 'movy' && tmdbId) {
		target = type === 'tv' ? `https://movy.pro/tv/${tmdbId}?s=${season}&e=${episode}` : `https://movy.pro/movie/${tmdbId}`;
	} else if (key === '7movies' && tmdbId) {
		target = type === 'tv' ? `https://7movies.to/tv/${tmdbId}/${season}/${episode}` : `https://7movies.to/movie/${tmdbId}`;
	} else if (key === 'youtube') {
		target = `https://www.youtube.com/results?search_query=${encodeURIComponent(type === 'tv' ? `${title} episode ${episode}` : `${title} full movie`)}`;
	}

	redirect(302, target);
};
