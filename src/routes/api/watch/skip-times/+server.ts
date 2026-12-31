import { json, error } from '@sveltejs/kit';
import { releaseParts } from '$lib/release';
import { skipTimesFor, type SkipSegment } from '$lib/server/metadata/skiptimes';
import { animeSkipTimes, animeSkipMixed, animeSkipCut } from '$lib/server/metadata/animeskip';
import { introDbTimes } from '$lib/server/metadata/introdb';
import { theIntroDbTimes } from '$lib/server/metadata/theintrodb';
import { chooseSkipSegments } from '$lib/skipChoice';
import type { RequestHandler } from './$types';

/**
 * Intro, recap and credits from the community databases at once: AniSkip and Anime Skip (anime,
 * each checks the cut), then IntroDB and TheIntroDB (any show). Each kind of part comes from
 * whichever more people sent it to (an anime one counts as ANIME_VOTES and wins ties). When TheIntroDB says people timed another cut
 * than this copy (another length), neither of the two is used (theintrodb.ts says why).
 * ?title=&year=&episode=<counted from the show's first>&duration=, and the player's own
 * &season=&number= when known (Anime Skip often goes by season). `year`: when the show began, as two can
 * have one name.
 */
export const GET: RequestHandler = async ({ url }) => {
	// (The player calls one of two shows with a name by its year, "Hunter x Hunter (1999)"; the anime databases don't.)
	const { title, year } = releaseParts(url.searchParams.get('title')?.trim() ?? '', url.searchParams.get('year') ?? '');
	const episode = Number(url.searchParams.get('episode'));
	const duration = Number(url.searchParams.get('duration'));
	const season = Number(url.searchParams.get('season')) || 0;
	const number = Number(url.searchParams.get('number')) || episode;

	if (!title || !Number.isInteger(episode) || episode < 1 || !(duration > 60)) {
		return error(400, 'Missing title, episode or duration');
	}

	const [aniSkip, animeSkip, introDb, theIntroDb, mixedKinds, animeCut] = await Promise.all([
		skipTimesFor(title, episode, duration, year).catch(() => [] as SkipSegment[]),
		animeSkipTimes(title, season, number, episode, duration, year).catch(() => [] as SkipSegment[]),
		introDbTimes(title, season, number, duration, year).catch(() => [] as SkipSegment[]),
		theIntroDbTimes(title, season, number, duration, year).catch(() => ({ segments: [] as SkipSegment[], otherCut: false })),
		animeSkipMixed(title, season, number, episode, year).catch(() => [] as SkipSegment['type'][]),
		animeSkipCut(title, season, number, episode, duration, year).catch(() => 'none' as const)
	]);
	// Each kind of part from the one more people agree on (skipChoice.ts explains the ordering,
	// the tie between the two anime databases and how another cut's IntroDB times are left out).
	return json(chooseSkipSegments({ aniSkip, animeSkip, introDb, theIntroDb, mixedKinds, animeSkipCut: animeCut, duration }));
};
