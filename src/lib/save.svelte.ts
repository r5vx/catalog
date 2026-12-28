/**
 * Changes made with a click, sent to the computer Catalog runs on, the same everywhere. When one doesn't get there
 * (a phone that lost the computer, say), a line at the bottom of the window says so (Notice.svelte) and the page puts
 * back what it had already changed. A title taken out of the library has its Undo on that line.
 */
import { invalidateAll } from '$app/navigation';
import { sendProblemReport } from '$lib/problemReport';

type Notice = { problem: string } | { removed: string; undo: string; back?: () => void };
export const notice = $state<{ last: Notice | null }>({ last: null });

type Method = 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** The fields of a page's own form ("?/saveLook"); a list gives its field several times. */
function formOf(fields: object) {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) if (one !== undefined) form.append(name, String(one));
	return form;
}

/** What it answered; null when it didn't work (said on screen by now, as `problem` if it was refused). */
export async function save<T = Record<string, unknown>>(path: string, change: object = {}, method: Method = 'POST', problem = "That didn't work. Try again."): Promise<T | null> {
	const response = await fetch(path, {
		method,
		...(path.includes('?/') ? { body: formOf(change) } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })
	}).catch(() => null);
	const answer = response?.ok ? await response.json().catch(() => ({})) : null;
	const worked = answer && answer.type !== 'failure' && answer.type !== 'error';
	if (!worked) {
		notice.last = { problem: response ? problem : "Catalog didn't answer. Try again." };
		// (Not no answer at all, which couldn't be told either; not one refused on purpose; and a 5xx the computer reports itself.)
		if (response && response.status < 500 && ![401, 403, 409, 429].includes(response.status)) sendProblemReport(`A click didn't work: ${path.split(/[?#]/)[0].replace(/\d{2,}/g, '#')}`, { error: problem, status: response.status, method });
	}
	else if (notice.last && 'problem' in notice.last) notice.last = null;
	return worked ? answer : null;
}

/** The same, and the page is asked for again with it. (Not when it failed: with no connection that made it the error page.) */
export async function saveAndShow(path: string, change: object = {}, method: Method = 'POST', problem?: string): Promise<boolean> {
	const saved = Boolean(await save(path, change, method, problem));
	if (saved) await invalidateAll();
	return saved;
}

const NOT_ADDED = "Couldn't add it. Try again.";

/** Into the library, or on your own list, with a status: its number there; null when it didn't work. */
export const addTitle = async (source: string, sourceId: string, status: string): Promise<number | null> =>
	(await save<{ id: number }>('/api/add', { source, sourceId, status }, 'POST', NOT_ADDED))?.id ?? null;

/** The same for a title known only by its name (what a friend is watching). */
export const addNamed = async (named: { title: string; year: string; type: string }, status: string) => Boolean(await save('/api/add', { ...named, status }, 'POST', NOT_ADDED));

/** A manga into the library with a status; one that's in it gets that status. */
export const addManga = async (manga: { title: string; year?: number | null; cover?: string | null; metaId?: number }, status: string) =>
	Boolean(await save('/api/manga/library', { ...manga, status }, 'POST', NOT_ADDED));

async function remove(from: string, what: object, title: string, back?: () => void): Promise<boolean> {
	const answer = await save<{ undo: string | null }>(from, what, 'DELETE', "Couldn't remove it. Try again.");
	// (No Undo: it was gone already.)
	if (answer) notice.last = answer.undo ? { removed: title, undo: answer.undo, back } : null;
	return Boolean(answer);
}

/**
 * Out of the library, with Undo, which brings it back as it was (src/lib/server/undoRemoval.ts). True when it's out.
 * `back` is for a page that keeps its own marks: it runs when the title is put back.
 */
export const removeTitle = (id: number, title: string, back?: () => void) => remove('/api/entries', { id }, title, back);

/** With its status and what was read of it. */
export const removeManga = (title: string, series?: string, back?: () => void) => remove('/api/manga', { title, series }, title, back);

/** "Hide from friends" and "Show to friends". */
export const hideFromFriends = (title: string, key: string | null | undefined, hidden: boolean) => save('/api/online', { action: 'hideTitle', title, key: key || undefined, hidden });
