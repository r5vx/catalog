/**
 * Links and small actions shared by the Friends page, friends' profiles and libraries, the room's
 * "started" box and the chat: where a title opens, watching along, adding one to Want to watch, and removing a friend.
 */
import { goto } from '$app/navigation';
import { confirmAction } from './confirm.svelte';
import { shortDate, shortDay } from './dates';
import { addManga, addNamed, addTitle, notice, save } from './save.svelte';
import { joinRoom, leaveRoom, together } from './watchTogether.svelte';

export type Watchable = { title: string; type: string; year?: string | number | null; season?: number; episode?: number };

/** The player, opening this film, episode, or manga by itself. */
export function watchHref(w: Watchable): string {
	if (w.type === 'manga') {
		const params = new URLSearchParams();
		if (w.year) params.set('year', String(w.year));
		const q = params.toString();
		return `/manga/${encodeURIComponent(w.title)}${q ? `?${q}` : ''}`;
	}
	const params = new URLSearchParams({ title: w.title, type: w.type === 'tv' ? 'tv' : 'movie', year: String(w.year ?? ''), auto: '1' });
	if (w.type === 'tv' && w.season) {
		params.set('resume_s', String(w.season));
		params.set('resume_e', String(w.episode ?? 1));
	}
	return `/watch?${params}`;
}

/** Into a friend's room by its code (`following`: watching along with them). What stopped it is said on screen. */
export async function enterRoom(code: string, following = ''): Promise<boolean> {
	const inside = together.code === code || (await joinRoom(code, following));
	if (!inside && together.problem) notice.last = { problem: together.problem };
	return inside;
}

/** Watching along with a friend: into their room, then what they're watching opens here at their place and follows their player. */
export async function watchAlong(what: Watchable & { room?: string }, name: string): Promise<void> {
	if (!what.room || (await enterRoom(what.room, name))) await goto(watchHref(what));
}

/** The same film, episode or manga on its own here: from your own place, not in step with them. */
export async function watchMyself(what: Watchable & { room?: string }): Promise<void> {
	// (Still in their room, the player would fall in step with them.)
	if (together.code && together.code === what.room) leaveRoom();
	await goto(watchHref(what));
}

/** A title's own page from its key: "tmdb:movie:550" opens /title/tmdb/movie:550. */
export function titleHref(key: string): string {
	const at = key.indexOf(':');
	return `/title/${key.slice(0, at)}/${encodeURIComponent(key.slice(at + 1))}`;
}

/** Where something a friend watched or read opens: manga by its name and year, the rest by its key. */
export function itemHref(item: { key: string; title: string; type?: string; year?: string | number | null }): string {
	return item.type === 'manga' ? watchHref({ title: item.title, type: 'manga', year: item.year }) : titleHref(item.key);
}

/** The episode or chapter watched last, or the run of them in one sitting: "S1E4", "S1E1–E4", "Ch. 12", "Ch. 1–98". */
export function placeTag(item: { type?: string; season?: number; episode?: number; fromSeason?: number; fromEpisode?: number }): string {
	if (!item.episode) return '';
	if (item.type === 'manga') return item.fromEpisode && item.fromEpisode !== item.episode ? `Ch. ${item.fromEpisode}–${item.episode}` : `Ch. ${item.episode}`;
	if (item.fromEpisode && (item.fromSeason !== item.season || item.fromEpisode !== item.episode)) {
		return item.fromSeason === item.season
			? `S${item.season}E${item.fromEpisode}–E${item.episode}`
			: `S${item.fromSeason}E${item.fromEpisode}–S${item.season}E${item.episode}`;
	}
	return `S${item.season}E${item.episode}`;
}

/** Into the library as Want to watch: by its key when there is one ("tmdb:movie:550"), else by name and year. True when it was added. */
export async function wantToWatch(what: { key?: string; title: string; year?: string | number | null; type?: string; poster?: string }): Promise<boolean> {
	if (what.type === 'manga') {
		const metaId = Number(what.key?.match(/^manga:al:(\d+)$/)?.[1]) || undefined;
		return addManga({ title: what.title, year: Number(what.year) || undefined, metaId, cover: what.poster }, 'planned');
	}
	const [source, ...number] = what.key?.split(':') ?? [];
	if (number.length) return (await addTitle(source, number.join(':'), 'planned')) !== null;
	return addNamed({ title: what.title, year: String(what.year ?? ''), type: what.type ?? '' }, 'planned');
}

/** Not a friend any more, once they're sure. True when it's done. */
export async function unfriend(friend: { id: string; name: string }): Promise<boolean> {
	const sure = await confirmAction({ title: `Remove ${friend.name} from your friends?`, confirmLabel: 'Remove' });
	return sure && (await save(`/api/online/c/friends/${friend.id}`, {}, 'DELETE')) !== null;
}

/**
 * When something was watched: Today, Yesterday, then the date itself ("Nov 12"; with the year when
 * it isn't this year). Owner, 2026-11-15 (Friends feed), and on profiles' Watched lately (2026-12-10).
 * `say` is the page's wording function, when it has one.
 */
export function watchedDay(at: number, say: (words: string) => string = (words) => words): string {
	const then = new Date(at);
	const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const days = Math.round((start(new Date()) - start(then)) / 86_400_000);
	if (days <= 0) return say('Today');
	if (days === 1) return say('Yesterday');
	return then.getFullYear() === new Date().getFullYear() ? shortDay(then) : shortDate(then);
}
