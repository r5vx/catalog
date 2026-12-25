import { shortDate } from './dates';
import { money } from './format';

/** Watch states. Change the labels here and they change everywhere in the app. */
export const STATUSES = [
	{ value: 'watching', label: 'Watching' },
	{ value: 'rewatching', label: 'Rewatching' },
	{ value: 'caught_up', label: 'Caught up' },
	{ value: 'completed', label: 'Completed' },
	{ value: 'planned', label: 'Want to watch' },
	{ value: 'paused', label: 'On hold' },
	{ value: 'dropped', label: 'Dropped' }
] as const;

/** The statuses a title can have: a film has no episodes still to come, so it's never Caught up. */
export const statusesFor = (film: boolean) => STATUSES.filter((s) => !film || s.value !== 'caught_up');
/** Those something can be added as: nobody rewatches what they haven't added yet. */
export const statusesToAdd = (film: boolean) => statusesFor(film).filter((s) => s.value !== 'rewatching');

/** Library choices that are remembered between visits (see the library's page.server.ts). */
export const KEPT_FILTERS = ['status', 'sort', 'tag', 'yearFrom', 'yearTo'] as const;

export type StatusValue = (typeof STATUSES)[number]['value'];

/**
 * Seen all of it: Completed; Rewatching (seen, and watching again); Caught up (every episode out
 * so far, the show still going: Re:Zero, 2026-10-26). Counted as watched wherever Completed is.
 */
export const WATCHED_STATUSES = ['completed', 'rewatching', 'caught_up'] as const;
export const isWatched = (status: string | null | undefined) => (WATCHED_STATUSES as readonly string[]).includes(status ?? '');
/** The same, for SQL: `status IN ${WATCHED_SQL}`. */
export const WATCHED_SQL = `(${WATCHED_STATUSES.map((s) => `'${s}'`).join(', ')})`;
/** The TV's and the Roku's library by one of its filters: "Watched" takes in Rewatching and Caught up too. */
export const hasStatus = (item: { status: string }, wanted: string) => !wanted || (wanted === 'completed' ? isWatched(item.status) : item.status === wanted);

/** `manga`: what's read says so. */
export const statusLabel = (value: string, manga = false) =>
	manga && value === 'watching' ? 'Reading'
		: manga && value === 'planned' ? 'Want to read'
		: (STATUSES.find((s) => s.value === value)?.label ?? value);

/** What a manga can be added as, in reading words. */
export const MANGA_STATUSES = statusesToAdd(false).map(({ value }) => ({ value, label: statusLabel(value, true) }));

/**
 * How the library can be ordered. `column` maps to a real database column, and
 * `group` is only there to keep the picker readable — there are enough of these
 * now that one flat list was a scroll.
 */
export const SORTS = [
	{ value: 'recent', label: 'Recently added', column: 'created_at', dir: 'desc', group: 'yours' },
	{ value: 'updated', label: 'Recently updated', column: 'updated_at', dir: 'desc', group: 'yours' },
	{ value: 'rating', label: 'My rating', column: 'rating', dir: 'desc', group: 'yours' },
	{ value: 'rewatches', label: 'Most rewatched', column: 'rewatches', dir: 'desc', group: 'yours' },
	{ value: 'finished', label: 'Recently finished', column: 'finished_on', dir: 'desc', group: 'yours' },

	{ value: 'public', label: 'TMDB / AniList', column: 'external_rating', dir: 'desc', group: 'scores' },
	{ value: 'imdb', label: 'IMDb rating', column: 'imdb_rating', dir: 'desc', group: 'scores' },
	{ value: 'rt', label: 'Rotten Tomatoes', column: 'rt_score', dir: 'desc', group: 'scores' },
	{ value: 'metacritic', label: 'Metacritic', column: 'metascore', dir: 'desc', group: 'scores' },
	{ value: 'votes', label: 'Most voted on', column: 'external_votes', dir: 'desc', group: 'scores' },

	{ value: 'title', label: 'Title (A–Z)', column: 'title', dir: 'asc', group: 'title' },
	{ value: 'year', label: 'Newest release', column: 'year', dir: 'desc', group: 'title' },
	{ value: 'oldest', label: 'Oldest release', column: 'year', dir: 'asc', group: 'title' },
	{ value: 'box', label: 'Box office', column: 'box_office', dir: 'desc', group: 'title' },
	{ value: 'runtime', label: 'Longest', column: 'runtime_minutes', dir: 'desc', group: 'title' }
] as const;

export type SortValue = (typeof SORTS)[number]['value'];

/** Headings for the sort picker, in the order they appear. */
export const SORT_GROUPS = [
	{ key: 'yours', label: 'Yours' },
	{ key: 'scores', label: 'Scores' },
	{ key: 'title', label: 'The title itself' }
] as const;

export const sortLabel = (value: string) =>
	SORTS.find((one) => one.value === value)?.label ?? 'Sort';

/* ------------------------------------------------------- showing the sort */

/** Enough of a card to describe the value it was sorted on. */
type Sortable = {
	runtimeMinutes?: number | null;
	boxOffice?: number | null;
	imdbRating?: number | null;
	rtScore?: number | null;
	metascore?: number | null;
	externalRating?: number | null;
	externalVotes?: number | null;
	rating?: number | null;
	rewatches?: number | null;
	createdAt?: string | null;
	updatedAt?: string | null;
	finishedOn?: string | null;
};

// (Made once: making one for every card was half the time a library of 500 took to open, 2026-12-12.)
const COUNT_FORMAT = new Intl.NumberFormat();

const dayOf = (value: string | null | undefined) => (value && shortDate(value)) || null;

/** "2h 46m" reads faster than "166 min" for anything over an hour. */
export const runtime = (minutes: number | null | undefined) => {
	if (minutes == null || minutes <= 0) return null;
	if (minutes < 60) return `${minutes}m`;
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`.replace(' 0m', '');
};


/**
 * What to show on a card for the order it's in.
 *
 * Sorting by box office and then having to open each title to see the figure
 * is no use — the number you sorted on should be the number on the card.
 * Returns null where the card already shows it (title, year) or where
 * there's nothing to show.
 */
export function sortBadge(entry: Sortable, sort: string): string | null {
	switch (sort) {
		case 'runtime':
			return runtime(entry.runtimeMinutes);
		case 'box':
			return money(entry.boxOffice);
		case 'imdb':
			return entry.imdbRating == null ? null : `IMDb ${entry.imdbRating.toFixed(1)}`;
		case 'rt':
			return entry.rtScore == null ? null : `RT ${entry.rtScore}%`;
		case 'metacritic':
			return entry.metascore == null ? null : `MC ${entry.metascore}`;
		case 'votes':
			return entry.externalVotes ? `${COUNT_FORMAT.format(entry.externalVotes)} votes` : null;
		case 'recent':
			return dayOf(entry.createdAt);
		case 'updated':
			return dayOf(entry.updatedAt);
		case 'finished':
			return dayOf(entry.finishedOn);
		case 'rating':
			return entry.rating == null ? null : entry.rating.toFixed(1);
		case 'public':
			return entry.externalRating == null ? null : entry.externalRating.toFixed(1);
		case 'rewatches':
			return entry.rewatches ? `Watched ×${entry.rewatches + 1}` : null;
		default:
			// Title and year are already on the card.
			return null;
	}
}

/* ------------------------------------------------------- where to watch */

/**
 * Countries "where to watch" can answer for.
 *
 * Streaming rights are sold country by country, so the answer is different in
 * each one and there's no worldwide version of it. These are the regions
 * JustWatch covers well; the names are left to the browser so they arrive in
 * whatever language it's set to.
 */
export const WATCH_REGIONS = [
	'AE', 'AR', 'AT', 'AU', 'BE', 'BR', 'CA', 'CH', 'CL', 'CO', 'CZ', 'DE',
	'DK', 'EE', 'EG', 'ES', 'FI', 'FR', 'GB', 'GR', 'HK', 'HU', 'ID', 'IE',
	'IL', 'IN', 'IT', 'JP', 'KR', 'MX', 'MY', 'NL', 'NO', 'NZ', 'PH', 'PL',
	'PT', 'RO', 'RU', 'SA', 'SE', 'SG', 'TH', 'TR', 'TW', 'US', 'VN', 'ZA'
] as const;

/** The colours a TV profile can have; a new one is given the next in turn. */
export const PROFILE_COLORS = ['#e994c2', '#5b8def', '#f2a541', '#4fbf8a', '#a77bea', '#ef6a5b', '#3fb8c4'];
