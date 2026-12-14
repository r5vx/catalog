/**
 * "Add to a list" from anywhere: a title's page, or a right-click menu on any card. The box itself is
 * <ListPicker />, placed once in the root layout.
 */
import { invalidate } from '$app/navigation';
import { LIST_KEY, type ListPick } from '$lib/lists';

type Open = { title: ListPick; at: { x: number; y: number } };

/** `changes` goes up with each change made in the box, for buttons that say how many lists a title is in. */
export const listPicker = $state<{ open: Open | null; changes: number }>({ open: null, changes: 0 });

/** Opens the box for `title` at a spot on the page: where it was clicked, or under a button. */
export function pickLists(title: ListPick, at: { x: number; y: number }) {
	listPicker.open = { title, at };
}

export function closeListPicker() {
	listPicker.open = null;
}

/** A list changed: pages showing lists ask again. */
export function listsChanged() {
	listPicker.changes++;
	void invalidate('catalog:lists');
}

/** Whether a title can go in a list: it needs its TMDB or AniList id. */
export const canList = (key: string | null | undefined): key is string => LIST_KEY.test(key ?? '');

/**
 * The right-click menus' line for it, where the click was: none for a title typed in by hand. Use it as
 * `...addToListItem({ key, title, … }, event)` in a ContextMenu's items.
 */
export function addToListItem(title: ListPick, at: { x: number; y: number }): { label: string; run: () => void }[] {
	return canList(title.key) ? [{ label: 'Add to a list…', run: () => pickLists(title, at) }] : [];
}
