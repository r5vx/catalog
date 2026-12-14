import { json, error } from '@sveltejs/kit';
import { releaseParts } from '$lib/release';
import { skipTimesFor, type SkipSegment } from '$lib/server/metadata/skiptimes';
import { animeSkipTimes, animeSkipMixed } from '$lib/server/metadata/animeskip';
import { introDbTimes } from '$lib/server/metadata/introdb';
import { theIntroDbTimes } from '$lib/server/metadata/theintrodb';
import type { RequestHandler } from './$types';

/** What an AniSkip or Anime Skip part counts as against IntroDB/TheIntroDB's sender counts. */
const ANIME_VOTES = 5;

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

	const [aniSkip, animeSkip, introDb, theIntroDb, mixedKinds] = await Promise.all([
		skipTimesFor(title, episode, duration, year).catch(() => [] as SkipSegment[]),
		animeSkipTimes(title, season, number, episode, duration).catch(() => [] as SkipSegment[]),
		introDbTimes(title, season, number, duration, year).catch(() => [] as SkipSegment[]),
		theIntroDbTimes(title, season, number, duration, year).catch(() => ({ segments: [] as SkipSegment[], otherCut: false })),
		animeSkipMixed(title, season, number, episode).catch(() => [] as SkipSegment['type'][])
	]);
	// Each kind of part from the one more people agree on. The anime databases don't say how many
	// sent a part, so each counts as ANIME_VOTES and wins ties: Dungeon Meshi E23's AniSkip intro was
	// 0:00–1:40 from one entry while 13 people on TheIntroDB had the song end at 1:30.
	const segments: SkipSegment[] = [];
	const crowd = theIntroDb.otherCut ? [] : [...theIntroDb.segments, ...introDb];
	const anime = [...aniSkip, ...animeSkip].map((s) => ({ ...s, votes: s.votes ?? ANIME_VOTES }));
	// (sort keeps the order of equals, so anime first on a tie)
	const all = [...anime, ...crowd].sort((a, b) => (b.votes ?? 1) - (a.votes ?? 1));
	for (const s of all) if (!segments.some((t) => t.type === s.type)) segments.push({ ...s });
	// Story over the song, by any of them (Anime Skip in any cut of the episode), wins: IntroDB had
	// Re:Zero S2E16's ending as a plain outro, Anime Skip as Mixed Credits, and auto-skip jumped
	// past the end of the episode's story.
	for (const s of segments) {
		const overlapping = all.some((o) => o.mixed && o.type === s.type && o.start < s.end && s.start < o.end);
		if (overlapping || mixedKinds.includes(s.type)) s.mixed = true;
	}
	// (AniSkip's may be timed on a copy up to half a minute longer than this one.)
	return json(segments.map(({ votes: _, ...s }) => ({ ...s, end: Math.min(s.end, duration) })).sort((a, b) => a.start - b.start));
};
