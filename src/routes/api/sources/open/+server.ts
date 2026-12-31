import { json, redirect } from '@sveltejs/kit';
import { ANIMEGG_ORIGIN, animeggFiles, animeggPlayer } from '$lib/animegg';
import { FANYME_ORIGIN, fanymePlayer, fanymeEpisodes, fanymeShowId } from '$lib/fanyme';
import { fanymeFiles, fanymeFilm } from '$lib/server/sources';
import { waitForListing } from '$lib/server/noAnswer';
import { rivePage } from '$lib/server/sources/rive';
import { hydrahdPage } from '$lib/server/sources/hydrahd';
import { ALL_SOURCES } from '$lib/sourceList';
import { searchTmdb } from '$lib/server/metadata/tmdb';
import { searchKaa } from '$lib/server/sources/kickassanime';
import { tmdbSeasonOf } from '$lib/server/episodeOrder';
import { fanymeKeyInPlayer, tmdbShow } from '$lib/server/combinedEpisodes';
import { locPage } from '$lib/server/sources/libraryOfCongress';
import { nfbFilmById, nfbFiles } from '$lib/server/sources/nfb';
import { arteFilmById, arteFiles } from '$lib/server/sources/arte';
import { publisherMatches } from '$lib/server/sources/official';
import { cachedYouTubeMovies, youtubeMovies } from '$lib/server/sources/youtubeMovies';
import type { RequestHandler } from './$types';

/**
 * Redirects to the exact movie/episode page on an external streaming source site
 * when the user clicks a source pill under a title's name. With `where=1` it answers { url } instead:
 * the desktop app asks that way, then opens the page in the computer's browser (openSourcePage in main.cjs).
 */
export const GET: RequestHandler = async ({ url }) => {
	const sourceName = (url.searchParams.get('source') ?? '').trim();
	const title = (url.searchParams.get('title') ?? '').trim();
	const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
	const year = Number(url.searchParams.get('year')) || undefined;
	const wantedSeason = Number(url.searchParams.get('season'));
	const wantedEpisode = Number(url.searchParams.get('episode'));
	const season = Number.isInteger(wantedSeason) && wantedSeason >= 0 ? wantedSeason : 1;
	const episode = Number.isInteger(wantedEpisode) && wantedEpisode >= 0 ? wantedEpisode : 1;
	let tmdbId = (url.searchParams.get('tmdb') ?? '').replace(/^(movie|tv):/, '');

	const info = ALL_SOURCES.find((s) => s.name.toLowerCase() === sourceName.toLowerCase());
	const domain = info?.domain ?? '';
	const key = sourceName.toLowerCase();

	if (!tmdbId && title && ['vidfast', 'rive', 'vixsrc', 'movy', '7movies', 'nfb', 'arte', 'animegg', 'library of congress'].includes(key)) {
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
			? `https://kaa.al/${best.slug}/ep-${episode}`
			: `https://kaa.al/search?q=${q}`;
	} else if (key === 'hianime') {
		target = `https://hianime.to/search?keyword=${q}`;
	} else if (key === 'allanime') {
		target = `https://allmanga.to/search-anime?cty=ALL&query=${q}`;
	} else if (key === 'anipm') {
		target = `https://ani.pm/search?q=${q}`;
	} else if (key === 'animegg') {
		const slot = url.searchParams.get('season') === '0' ? 0 : season;
		const copies = animeggFiles(Number(tmdbId));
		const selected = copies.get(`${slot}-${episode}`) ?? (!url.searchParams.has('season') ? copies.values().next().value : undefined);
		const copy = type === 'tv' ? selected?.files[0] : undefined;
		target = animeggPlayer(copy?.shareKey)?.page ?? (title ? `${ANIMEGG_ORIGIN}/search/?q=${q}` : ANIMEGG_ORIGIN);
	} else if (key === 'fanyme') {
		const specials = url.searchParams.get('season') === '0';
		target = title ? `${FANYME_ORIGIN}/catalog/all?search=${q}` : FANYME_ORIGIN;
		if (type === 'movie' && title) {
			const files = await waitForListing('Fanyme', fanymeFilm(title, String(year ?? ''), false, Number(tmdbId) || 0), 7000);
			const share = files?.[0]?.shareKey;
			if (share) target = fanymePlayer(share)?.page ?? target;
		} else if (type === 'tv') {
			const show = title ? await tmdbShow(title, String(year ?? ''), Number(tmdbId) || 0) : null;
			const id = show?.id ?? Number(tmdbId);
			const playerKey = fanymeKeyInPlayer(id, specials ? 0 : season, episode);
			const found = !playerKey && show ? await fanymeFiles(show, title, 6000) : null;
			const copy = specials
				? [...(found?.values() ?? [])].find(e => e.tmdbEpisode === episode)
				: found?.get(`${tmdbSeasonOf(id, season)}-${episode}`) ?? (url.searchParams.has('episode') ? undefined : found && [...found.values()][0]);
			const share = playerKey ?? copy?.files[0]?.shareKey;
			if (share) target = fanymePlayer(share)?.page ?? target;
			else if (Number(tmdbId) === fanymeShowId && (specials || !url.searchParams.has('season'))) {
				target = fanymeEpisodes.find(e => e.tmdbEpisode === (specials ? episode : 1))?.page ?? target;
			}
		}
	} else if (key === 'animesuge') {
		target = `https://animesuge.cz/filter?keyword=${q}`;
	} else if (key === 'showbox') {
		target = `https://www.showbox.media/search?keyword=${q}`;
	} else if (key === 'vidfast' && tmdbId) {
		target = type === 'tv' ? `https://vidfast.vc/tv/${tmdbId}/${season}/${episode}` : `https://vidfast.vc/movie/${tmdbId}`;
	} else if (key === 'rive' && /^[1-9]\d*$/.test(tmdbId)) {
		const slot = url.searchParams.get('season') === '0' ? 0 : season;
		target = rivePage({ type, id: Number(tmdbId), season: slot, episode });
	} else if (key === 'hydrahd') {
		const slot = url.searchParams.get('season') === '0' ? 0 : season;
		target = await hydrahdPage(title, { type, id: Number(tmdbId), season: slot, episode });
	} else if (key === 'vixsrc' && tmdbId) {
		target = type === 'tv' ? `https://vixsrc.to/tv/${tmdbId}/${season}/${episode}` : `https://vixsrc.to/movie/${tmdbId}`;
	} else if (key === 'movy' && tmdbId) {
		target = type === 'tv' ? `https://www.movy.sc/tv/${tmdbId}/${season}/${episode}` : `https://www.movy.sc/movie/${tmdbId}`;
	} else if (key === '7movies' && tmdbId) {
		target = type === 'tv' ? `https://7movies.la/tv/${tmdbId}/${season}/${episode}` : `https://7movies.la/movie/${tmdbId}`;
	} else if (key === 'library of congress') {
		target = locPage(Number(tmdbId)) ?? 'https://www.loc.gov/collections/national-screening-room/';
	} else if (key === 'nfb' || key === 'arte') {
		// The film's or episode's own page; the site's search when it can't be told.
		const show = type === 'tv' ? await tmdbShow(title, year ? String(year) : '').catch(() => null) : null;
		const copies = show
			? await (key === 'nfb' ? nfbFiles : arteFiles)(show, 8000).then((files) => files.get(`${season}-${episode}`) ?? [...files.values()][0])
			: await (key === 'nfb' ? nfbFilmById : arteFilmById)(Number(tmdbId), title, year ? String(year) : '').catch(() => []);
		const sk = copies?.[0]?.shareKey ?? '';
		const nfbSlug = /^nfb:([\w-]+)$/.exec(sk)?.[1];
		const arteId = /^arte:(\d{6}-\d{3}-[A-Z])$/.exec(sk)?.[1];
		target = nfbSlug ? `https://www.nfb.ca/film/${nfbSlug}/` : arteId ? `https://www.arte.tv/en/videos/${arteId}/` : (key === 'nfb' ? `https://www.nfb.ca/search/?q=${q}` : `https://www.arte.tv/en/search/?q=${q}`);
	} else if (key === 'youtube') {
		let video = '';
		const numeric = /^\d{1,10}$/.test(tmdbId) ? Number(tmdbId) : 0;
		try {
			if (numeric) {
				if (type === 'movie') {
					const movies = cachedYouTubeMovies(numeric) ?? (await youtubeMovies(title, String(year ?? ''), numeric));
					video = movies.find((row) => row.videoId)?.videoId ?? '';
				}
				if (!video) {
					const matches = await publisherMatches(title, String(year ?? ''), type, `${type}:${numeric}`);
					// For a show, open the requested episode, not whichever episode was matched first.
					const match = type === 'tv'
						? matches.find((row) => row.videoId && row.season === season && row.episode === episode)
						: matches.find((row) => row.videoId);
					video = match?.videoId ?? '';
				}
			}
		} catch {}
		target = video
			? `https://www.youtube.com/watch?v=${encodeURIComponent(video)}`
			: `https://www.youtube.com/results?search_query=${encodeURIComponent(type === 'tv' ? `${title} episode ${episode}` : `${title} full movie`)}`;
	}

	if (url.searchParams.get('where') === '1') return json({ url: target });
	redirect(302, target);
};
