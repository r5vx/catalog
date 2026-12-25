import { json, error } from '@sveltejs/kit';
import { createFromResult } from '$lib/server/entries';
import { findOnTmdb } from '$lib/server/linkEntry';
import { entryIdForSource, entryNow, hideCompletedFromContinueWatching, incrementRewatches, pickedAgain, setEntryFields, setTitleStatus, titleBasics, titleReached, titleStarted, type QuickFields } from '$lib/server/db/queries';
import { STATUSES } from '$lib/constants';
import { markEpisodesUpTo } from '$lib/server/episodesReached';
import { statusAtTheEnd } from '$lib/server/stillAiring';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import { removeTitle } from '$lib/server/undoRemoval';
import type { SearchResult } from '$lib/server/metadata';
import type { RequestHandler } from './$types';

/** Quick-add straight from a search result, without opening a form. */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as {
		result?: SearchResult;
		categoryId?: number;
		markWatchedToday?: boolean;
		lastSeason?: number | null;
		lastEpisode?: number | null;
		status?: string;
	};

	if (!body.result?.title) error(400, 'No result supplied.');
	const owner = currentProfile() === MAIN_PROFILE;

	// Only a name (Continue Watching's Mark as completed for something not in the library): found
	// on TMDB first, or nothing else (synopsis, cast, scores) could ever be looked up for it.
	let result = body.result;
	if (!result.sourceId) {
		const match = await findOnTmdb(result.title, result.categorySlug, result.year);
		if (!match && !owner) error(404, "Couldn't find that title");
		if (match) result = match;
	}

	// Already here (added a moment ago from another page or the phone): that one, not a second.
	const here = result.sourceId ? entryIdForSource(result.source, result.sourceId) : null;
	if (here) {
		pickedAgain(here, body.status ?? 'completed');
		return json({ id: here });
	}

	const id = createFromResult(result, {
		categoryId: body.categoryId,
		status: body.status,
		markWatchedToday: body.markWatchedToday ?? true,
		lastSeason: body.lastSeason ?? null,
		lastEpisode: body.lastEpisode ?? null
	});

	return json({ id });
};

export const PATCH: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as { id: number; action: string; fromPlayback?: boolean; season?: number; episode?: number; further?: boolean; status?: string; fields?: Record<string, unknown> };
	if (!body.id) return error(400, 'Missing id');
	const owner = currentProfile() === MAIN_PROFILE;

	if (body.action === 'complete') {
		setTitleStatus(body.id, 'completed', body.fromPlayback === true);
		// Marked completed by hand: out of Continue Watching too.
		hideCompletedFromContinueWatching(body.id);
	} else if (body.action === 'finished_show') {
		// The player reached the end of the last episode out: Caught up while the show is still going, Completed once
		// it has ended. (One being watched again counts a rewatch with it.)
		const entry = titleBasics(body.id);
		if (!entry) return error(404, 'No such entry');
		const status = await statusAtTheEnd(entry);
		setTitleStatus(body.id, status);
		// Autosync finishing the last episode is the same as "Mark as completed": its place must
		// leave Continue Watching even when a partial episode list meant noteCaughtUp was skipped.
		hideCompletedFromContinueWatching(body.id);
		return json({ ok: true, status });
	} else if (body.action === 'status' && (body.status === 'rewatching' || body.status === 'watching')) {
		// The player: a watched show started again from earlier on, or a new episode of one.
		setTitleStatus(body.id, body.status);
	} else if (body.action === 'started') return json({ ok: true, status: titleStarted(body.id) });
	else if (body.action === 'update_progress') {
		if (body.season == null || body.episode == null) return error(400, 'Missing season/episode');
		// (`further`: episodes ticked by hand, which only ever move it on.)
		return json({ ok: true, reached: titleReached(body.id, body.season, body.episode, body.further === true) });
	}
	// Ratings, dates and rewatches are only in the library itself, not on someone else's own list.
	else if (!owner) return error(403, 'Not on this profile');
	else if (body.action === 'rewatch') {
		const was = entryNow(body.id);
		if (!was) return error(404, 'No such entry');
		// (A show being watched again is done with that: Completed, or Caught up while it's still going.)
		const ended = was.status === 'rewatching' && !was.movie ? await statusAtTheEnd(was) : 'completed';
		return json({ ok: true, ...incrementRewatches(body.id, ended) });
	}
	else if (body.action === 'set') {
		// The clicks on an entry's page, and the player's "Rate it": only the fields sent change.
		const fields = quickFields(body.fields ?? {});
		if (!fields) return error(400, 'Nothing to change');
		const saved = setEntryFields(body.id, fields);
		// QuickEdit's status menu changes the entry through `set`, not `complete`; finishing a
		// series there must leave Continue Watching just like the manual Mark as completed button.
		if (fields.status === 'completed' || fields.status === 'caught_up') hideCompletedFromContinueWatching(body.id);
		// "Up to S2E3": the episodes before it count as watched too (src/lib/server/episodesReached.ts).
		const marked =
			fields.lastSeason && fields.lastEpisode
				? await markEpisodesUpTo(Number(body.id), fields.lastSeason, fields.lastEpisode).catch(() => 0)
				: 0;
		return json({ ok: true, ...saved, marked });
	}
	else return error(400, 'Unknown action');

	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as { id: number };
	if (!body.id) return error(400, 'Missing id');
	return json({ ok: true, undo: removeTitle(body.id) });
};

/** The quick fields from a request, checked: a rating 0–10 (or none), a known status, and so on. */
function quickFields(raw: Record<string, unknown>): QuickFields | null {
	const fields: QuickFields = {};
	const count = (value: unknown, most: number) => {
		if (value === null) return null;
		const n = Number(value);
		return Number.isFinite(n) ? Math.min(most, Math.max(0, Math.round(n))) : undefined;
	};
	if ('rating' in raw) {
		const n = raw.rating === null ? null : Number(raw.rating);
		if (n === null) fields.rating = null;
		else if (Number.isFinite(n)) fields.rating = Math.min(10, Math.max(0, Math.round(n * 2) / 2));
	}
	if (typeof raw.status === 'string' && STATUSES.some((s) => s.value === raw.status)) fields.status = raw.status;
	if (typeof raw.favorite === 'boolean') fields.favorite = raw.favorite;
	if ('rewatches' in raw) {
		const n = count(raw.rewatches, 999);
		if (typeof n === 'number') fields.rewatches = n;
	}
	if ('lastSeason' in raw) {
		const n = count(raw.lastSeason, 999);
		if (n !== undefined) fields.lastSeason = n;
	}
	if ('lastEpisode' in raw) {
		const n = count(raw.lastEpisode, 9999);
		if (n !== undefined) fields.lastEpisode = n;
	}
	return Object.keys(fields).length ? fields : null;
}
