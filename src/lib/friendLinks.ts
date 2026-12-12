/**
 * Links and small actions shared by the Friends page, friends' profiles and libraries, the room's
 * "started" box and the chat: where a title opens, and adding one to Want to watch.
 */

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

/**
 * Into the library as Want to watch: by its key when there is one ("tmdb:movie:550"), else by
 * name and year (a friend's "Watching now" only has those). True when it was added.
 */
export async function wantToWatch(what: { key?: string; title: string; year?: string | number | null; type?: string; poster?: string }): Promise<boolean> {
	if (what.type === 'manga') {
		const metaId = Number(what.key?.match(/^manga:al:(\d+)$/)?.[1]) || undefined;
		const response = await fetch('/api/manga/library', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title: what.title, year: Number(what.year) || undefined, metaId, cover: what.poster, status: 'planned' })
		}).catch(() => null);
		return response?.ok === true;
	}
	const at = what.key ? what.key.indexOf(':') : -1;
	const body =
		what.key && at > 0
			? { source: what.key.slice(0, at), sourceId: what.key.slice(at + 1), status: 'planned' }
			: { title: what.title, year: String(what.year ?? ''), type: what.type ?? '', status: 'planned' };
	try {
		const response = await fetch('/api/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
		return response.ok;
	} catch {
		return false;
	}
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
	const sameYear = then.getFullYear() === new Date().getFullYear();
	return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** "Joined March 2026", "Friends since 3 days ago": a date as a month and year. */
export const monthYear = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
