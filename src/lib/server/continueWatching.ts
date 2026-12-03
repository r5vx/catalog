import { continueWatchingList, forgetFinishedSubtitles, libraryProgressTmdbId, rememberProgressIdentity, type ContinueItem } from './db/queries';
import { releaseParts, sameName, tmdbIdFromCopy } from '../release';
import { tmdbShow } from './combinedEpisodes';
import { tmdbGet, type TmdbItem } from './metadata/tmdb';

async function repairRelease(item: ContinueItem): Promise<ContinueItem> {
	if (item.type !== 'movie' && item.type !== 'tv') return item;
	const { title, year } = releaseParts(item.title);
	let releaseYear = item.releaseYear || year;
	let tmdbId = item.tmdbId || libraryProgressTmdbId(title, item.type, releaseYear) || tmdbIdFromCopy(item.savedCopy ?? '', item.type);
	if ((!releaseYear && (item.needsRelease || tmdbId)) || (releaseYear && !tmdbId)) {
		const poster = /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+(\/[^/?#]+)$/.exec(item.savedPoster ?? '')?.[1];
		const detail = tmdbId ? await tmdbGet<TmdbItem>(`/${item.type}/${tmdbId}`) : null;
		const dateOf = (hit: TmdbItem) => item.type === 'movie' ? hit.release_date : hit.first_air_date;
		const candidates = detail ? [detail] : !tmdbId && (releaseYear || poster)
			? (await tmdbGet<{ results: TmdbItem[] }>(`/search/${item.type}`, { query: title }))?.results.filter(hit => releaseYear ? dateOf(hit)?.slice(0, 4) === releaseYear : hit.poster_path === poster) ?? []
			: [];
		const matches = candidates.filter(hit => sameName({ id: hit.id, name: hit.title ?? hit.name, original_name: hit.original_title ?? hit.original_name }, title));
		if (matches.length === 1) {
			const hit = matches[0];
			const date = dateOf(hit);
			if (date && /^\d{4}-/.test(date)) {
				releaseYear = date.slice(0, 4);
				tmdbId = hit.id;
			}
		}
	}
	if (releaseYear && (tmdbId || item.needsRelease) && (tmdbId !== item.tmdbId || releaseYear !== item.releaseYear)) {
		rememberProgressIdentity(item.title, item.type, item.season, item.episode, tmdbId, releaseYear);
	}
	if (!releaseYear || !item.needsRelease) return releaseYear ? { ...item, releaseYear, tmdbId } : item;
	const params = new URLSearchParams({ title, type: item.type, auto: '1', year: releaseYear });
	if (item.type === 'tv') {
		params.set('resume_s', String(item.season));
		params.set('resume_e', String(item.episode));
	}
	return { ...item, needsRelease: false, href: `/watch?${params}`, releaseYear, tmdbId, posterUrl: item.savedPoster || null };
}

/**
 * Continue Watching, with TMDB's poster for shows that have none (one only another source has,
 * or one Showbox's poster didn't come through for). Saved TMDB answers make this instant after
 * the first time; it never holds the page up more than a second and a half.
 */
export async function continueWatchingWithPosters() {
	// Anything just finished or taken off Continue Watching lets go of its kept subtitles.
	forgetFinishedSubtitles();
	const list = continueWatchingList(true);
	const missing = list.filter((item) => (!item.posterUrl && item.type === 'tv') || item.needsRelease || item.releaseYear || releaseParts(item.title).year || item.tmdbId || tmdbIdFromCopy(item.savedCopy ?? '', item.type));
	const completed = new Map<ContinueItem, ContinueItem>();
	if (missing.length) await Promise.race([
		Promise.all(
			missing.map(async (item) => {
				const fixed = await repairRelease(item).catch(() => item);
				completed.set(item, fixed);
				if (!fixed.posterUrl && !fixed.needsRelease && fixed.type === 'tv') {
					const { title, year } = releaseParts(fixed.title);
					const posterUrl = (await tmdbShow(title, fixed.releaseYear || year).catch(() => null))?.poster ?? null;
					completed.set(item, { ...fixed, posterUrl });
				}
			})
		),
		new Promise((resolve) => setTimeout(resolve, 1500))
	]);
	return list.map((item) => {
		const { savedCopy, savedPoster, ...card } = completed.get(item) ?? item;
		return card;
	});
}
