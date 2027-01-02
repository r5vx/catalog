import { mergeAnimeSeasons } from './seasonMerge';
import { warmWatchOrders } from './watchOrders';
import { fillAllOtherNames } from './otherNames';
import { eraseExpiredNotes } from './db/notes';
import { db } from './db';
import { getEntry, getOrderCache, saveScores, saveOverview, saveFacts, saveOrderCache } from './db/queries';
import { addTags, setTags } from './db/tags';
import { setCast } from './db/people';
import { fetchDetails } from './metadata/details';
import { animeTagsForTmdb } from './metadata/animeTags';
import { fetchScores, omdbConfigured } from './metadata/omdb';

/**
 * Filling in what the search results never carried.
 *
 * Adding a title by search stores what the *search* endpoint returns, and that
 * has no runtime, no IMDb score and no box office. Those come from the detail
 * endpoints, which used to be asked only for tags and cast — so sorting by
 * "Longest" had nothing to sort and sorting by a score covered whatever
 * handful of titles you happened to have opened.
 *
 * This walks the library once and asks for the rest. It starts on its own a
 * few seconds after the app opens — it's hundreds of API calls, but they only
 * happen once and nobody should have to know to press a button to make sorting
 * by runtime work.
 */

export type BackfillState = {
	status: 'idle' | 'working' | 'done';
	done: number;
	total: number;
	label: string;
	message?: string;
};

let state: BackfillState = { status: 'idle', done: 0, total: 0, label: '' };

export const backfillState = (): BackfillState => state;

/**
 * What still needs asking about.
 *
 * "Missing a runtime" is not the same as "nobody has looked". A short film, a
 * series TMDB has no episode length for, anything OMDb has never heard of —
 * those come back empty however many times you ask, and counting them as
 * outstanding meant the number never reached zero. Once a lookup has happened
 * the stamp says so, and the title is left alone.
 */
const OUTSTANDING = `
	source_id IS NOT NULL
	AND (
		(details_checked_at IS NULL
			AND (runtime_minutes IS NULL OR overview IS NULL OR overview = ''))
		OR id IN (%MIXED%)
		%SCORES%
	)
`;

/**
 * Casts with actors of other titles among them, told by several people billed first. Rebuilding the damaged
 * library in September 2026 left 18 shows so (Samuel L. Jackson in Squid Game); asked for again, they come right.
 */
const MIXED_CASTS = 'SELECT entry_id FROM entry_cast WHERE ord = 0 GROUP BY entry_id HAVING COUNT(*) > 1';
const castIsMixed = (id: number) => Boolean(db.prepare(`SELECT 1 WHERE ? IN (${MIXED_CASTS})`).get(id));

/** The same condition, with the scores half included only when OMDb can answer. */
const outstanding = () =>
	OUTSTANDING.replace('%MIXED%', MIXED_CASTS).replace('%SCORES%', omdbConfigured() ? 'OR scores_checked_at IS NULL' : '');

/** How many entries are still missing something worth having. */
export function missingCount(): number {
	return (
		db.prepare(`SELECT COUNT(*) AS n FROM entries WHERE ${outstanding()}`).get() as { n: number }
	).n;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const DAY = 24 * 60 * 60 * 1000;

/** Gentle on the APIs — a few hundred calls shouldn't look like an attack. */
const BETWEEN_CALLS = 120;

export function startBackfill(): boolean {
	if (state.status === 'working') return true;

	const ids = (
		db.prepare(`SELECT id FROM entries WHERE ${outstanding()} ORDER BY id`).all() as {
			id: number;
		}[]
	).map((row) => row.id);

	state = { status: 'working', done: 0, total: ids.length, label: 'Starting…' };

	if (ids.length === 0) {
		state = { status: 'done', done: 0, total: 0, label: '', message: 'Nothing was missing.' };
		return true;
	}

	// Deliberately not awaited: the request returns and the page polls.
	run(ids);
	return true;
}

async function run(ids: number[]) {
	// Titles that gained something, and titles the databases simply had
	// nothing more for. The second number is the interesting one: it's why
	// the count used to sit at 44 no matter how many times you pressed go.
	let gained = 0;
	let empty = 0;
	let unreachable = 0;

	for (const [index, id] of ids.entries()) {
		if (state.status !== 'working') return;

		const entry = getEntry(id);
		if (!entry?.sourceId) {
			state = { ...state, done: index + 1 };
			continue;
		}

		state = { ...state, done: index, label: entry.title };

		let better = false;
		// A title nobody could reach is not a title with nothing to give, and
		// the finishing message shouldn't claim otherwise after an offline run.
		let reached = true;

		try {
			const mixed = castIsMixed(id);
			if (mixed || (entry.detailsCheckedAt == null && (entry.runtimeMinutes == null || !entry.overview))) {
				const details = await fetchDetails(entry.source, entry.sourceId);

				if (details.title) {
					if (details.overview && !entry.overview) {
						saveOverview(id, details.overview);
						better = true;
					}
					if (details.tags.length > 0) setTags(id, details.tags, entry.source === 'tmdb');
					if (details.cast.length > 0) setCast(id, details.cast);
					if (mixed && details.cast.length > 0) better = true;

					saveFacts(id, {
						runtimeMinutes: details.runtimeMinutes,
						episodesTotal: details.episodesTotal,
						// Asked and answered — even an answer with no runtime in it.
						checked: true
					});

					if (entry.runtimeMinutes == null && details.runtimeMinutes != null) better = true;
				} else {
					reached = false;
				}

				await pause(BETWEEN_CALLS);
			}

			if (omdbConfigured() && !entry.scoresCheckedAt) {
				const fresh = await fetchScores({
					imdbId: getEntry(id)?.imdbId ?? entry.imdbId,
					title: entry.title,
					year: entry.year,
					isSeries: Boolean(entry.episodesTotal)
				});

				// null means we couldn't ask — don't record that as checked.
				if (fresh) {
					saveScores(id, fresh);
					if (fresh.imdbRating != null || fresh.rtScore != null || fresh.metascore != null) {
						better = true;
					}
				} else {
					reached = false;
				}

				await pause(BETWEEN_CALLS);
			}
		} catch {
			// One title failing shouldn't stop the other three hundred.
			reached = false;
		}

		if (better) gained += 1;
		else if (reached) empty += 1;
		else unreachable += 1;

		state = { ...state, done: index + 1 };
	}

	state = {
		status: 'done',
		done: ids.length,
		total: ids.length,
		label: '',
		message: summarise(gained, empty, unreachable)
	};
}

/**
 * What to say when it finishes.
 *
 * "Filled in 0 runtimes" reads like a failure when it usually isn't — the
 * databases have nothing for some titles and never will. Saying so, once,
 * is better than a zero that looks broken.
 */
function summarise(gained: number, empty: number, unreachable: number): string {
	const titles = (n: number) => `${n} title${n === 1 ? '' : 's'}`;

	const parts: string[] = [];

	if (gained > 0) parts.push(`Filled in ${titles(gained)}.`);

	if (empty > 0) {
		parts.push(
			gained > 0
				? `The other ${empty} had nothing more to give, so they won't be asked about again.`
				: `Checked ${titles(empty)} — the databases had nothing more for them, so they won't be asked about again.`
		);
	}

	// Worth saying plainly: these will be tried again, and nothing was lost.
	if (unreachable > 0) parts.push(`${titles(unreachable)} couldn't be reached, and will be retried.`);

	return parts.join(' ') || 'Nothing was missing.';
}

let fillingAnimeTags = false;

/**
 * AniList's own descriptive tags (Isekai, Time Skip, Female Protagonist…) for anime already in
 * the library, whether the library got it from AniList or from TMDB. Entries added before those
 * were read only had genres and studios. Asked one at a time with a breath between; the first
 * that can't be reached stops this run, and a later run goes on from there. A title AniList has
 * no match for is left alone for a week, a matched one for 30 days (or until its row changes).
 */
export async function fillAnimeTags(): Promise<void> {
	if (fillingAnimeTags) return;
	fillingAnimeTags = true;
	try {
		const rows = db
			.prepare(
				`SELECT e.id, e.source, e.source_id AS sourceId, e.title, e.year, e.other_titles AS otherTitles
				 FROM entries e LEFT JOIN categories c ON c.id = e.category_id
				 WHERE e.source_id IS NOT NULL AND e.source_id != ''
				   AND (e.source = 'anilist' OR (e.source = 'tmdb' AND c.slug = 'anime'))
				   AND NOT EXISTS (
					 SELECT 1 FROM entry_tags et JOIN tags t ON t.id = et.tag_id
					 WHERE et.entry_id = e.id AND t.kind = 'tag'
				   )
				 ORDER BY e.id`
			)
			.all() as { id: number; source: string; sourceId: string; title: string; year: number | null; otherTitles: string | null }[];
		let retryLater = false;
		for (const row of rows) {
			// A title whose TMDB alternative names are still on their way: wait for them once.
			if (row.source === 'tmdb' && row.otherTitles === null) {
				retryLater = true;
				continue;
			}
			const doneKey = `anime-tags-done2|${row.id}|${row.source}|${row.sourceId}|${row.year ?? ''}`;
			const done = getOrderCache(doneKey);
			if (done) {
				const freshFor = done.value === 'tags' ? 30 * DAY : done.value === 'none' ? 7 * DAY : 0;
				if (freshFor && Date.now() - done.at < freshFor) continue;
			}
			if (state.status === 'working') {
				// (The ordinary backfill is asking AniList too: let it finish first.)
				retryLater = true;
				break;
			}
			if (row.source === 'anilist') {
				const details = await fetchDetails('anilist', row.sourceId, true);
				// Unanswered or still the old cached answer without descriptive tags: try again later,
				// and never cache that as done or replace the tags it has with the older ones.
				if (!details.title || details.tagsVersion !== 1) {
					retryLater = true;
					break;
				}
				setTags(row.id, details.tags);
				saveOrderCache(doneKey, details.tags.some((tag) => tag.kind === 'tag') ? 'tags' : 'none', Date.now());
			} else {
				const names = [row.title, ...(row.otherTitles ?? '').split('\n').map((name) => name.trim()).filter(Boolean)];
				const tags = await animeTagsForTmdb(names, row.year, row.sourceId.startsWith('movie:'));
				if (tags === null) {
					retryLater = true;
					break;
				}
				if (tags.length) addTags(row.id, tags);
				saveOrderCache(doneKey, tags.length ? 'tags' : 'none', Date.now());
			}
			// AniList allows about 30 requests a minute, shared with pages and searches: leave some room.
			await pause(2500);
		}
		if (retryLater) setTimeout(() => fillAnimeTags().catch(() => {}), 60_000).unref?.();
	} finally {
		fillingAnimeTags = false;
	}
}

/* ------------------------------------------------------------- on its own */

/** So a reload of this module in dev doesn't queue a second run. */
let scheduled = false;

/**
 * Begins filling things in shortly after the app starts.
 *
 * Delayed rather than immediate so opening Catalog stays instant — the first
 * seconds belong to the library rendering, not to three hundred lookups. It
 * does nothing when there is nothing missing, which is the usual case.
 */
export function scheduleBackfill(delayMs = 8000): void {
	if (scheduled) return;
	scheduled = true;

	// Later than the rest, so its AniList lookups don't land on top of Browse warming up.
	setTimeout(() => {
		mergeAnimeSeasons().catch((error) => console.error('[season-merge]', error));
	}, 45_000).unref?.();

	// Notes that have sat in Recently deleted for a week go for good.
	try {
		eraseExpiredNotes();
	} catch (error) {
		console.error('[notes]', error);
	}

	// Other names for searching ("Dungeon Meshi"), for titles nobody has asked about yet.
	setTimeout(() => {
		fillAllOtherNames().catch((error) => console.error('[other-names]', error));
	}, 30_000).unref?.();

	// Watch orders open from saved answers; this refreshes old ones before you get there.
	setTimeout(() => {
		warmWatchOrders().catch((error) => console.error('[watch-orders]', error));
	}, 15_000).unref?.();

	// AniList's descriptive tags (Isekai, Time Skip…) for anime already in the library. One at a time, gently.
	setTimeout(() => {
		fillAnimeTags().catch((error) => console.error('[anime-tags]', error));
	}, 75_000).unref?.();

	const timer = setTimeout(() => {
		try {
			if (missingCount() > 0) startBackfill();
		} catch {
			// A library that will not open has bigger problems than runtimes.
		}
	}, delayMs);

	// Never hold the process open for this.
	timer.unref?.();
}
