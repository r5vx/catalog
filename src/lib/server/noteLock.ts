/**
 * Which locked pages this device may open.
 *
 * Typing the PIN opens all of them until the app closes. Locking a page without typing it keeps only
 * that page open, for whoever is looking at it. Until 2026-12-14 that opened every locked page, so
 * anyone could read them all by locking a new one.
 */
import type { Cookies } from '@sveltejs/kit';
import { lockedNotes } from './db/notes';
import { notePageToken, notesToken } from './settings';

const ALL = 'catalog_notes';
const ONE = 'catalog_note_';
/** No end date: closing the app locks the pages again. */
const SESSION = { path: '/', httpOnly: true, sameSite: 'lax', secure: false } as const;

const matches = (cookie: string | undefined, token: string) => Boolean(token) && cookie === token;

/** Whether this device may read and change the page. */
export const mayOpenNote = (note: { id: number; locked: boolean }, cookies: Cookies): boolean =>
	!note.locked || matches(cookies.get(ALL), notesToken()) || matches(cookies.get(ONE + note.id), notePageToken(note.id));

/** Whether this device may have a full backup: every locked page is in it, as it was written. */
export const mayBackUp = (cookies: Cookies): boolean => lockedNotes().every((note) => mayOpenNote(note, cookies));

/** The PIN was typed. */
export const openAllNotes = (cookies: Cookies): void => cookies.set(ALL, notesToken(), SESSION);

/** The page was locked from here just now. */
export const openThisNote = (cookies: Cookies, id: number): void => cookies.set(ONE + id, notePageToken(id), SESSION);

/** "Lock again now". */
export function closeNotes(cookies: Cookies): void {
	for (const { name } of cookies.getAll()) if (name === ALL || name.startsWith(ONE)) cookies.delete(name, { path: '/', secure: false });
}
