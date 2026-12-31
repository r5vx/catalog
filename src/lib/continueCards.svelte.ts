/**
 * Home's Continue watching on the computer and on phones: what each card's menu does, and those taken off, which go
 * at once.
 */
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { withBack } from './back';
import type { MenuItem } from './ContextMenu.svelte';
import type { KeptFromFriends } from './keptFromFriends.svelte';
import { save, saveAndShow } from './save.svelte';
import type { ContinueItem } from './server/db/queries';
import { canComplete, completeStarted, offContinue } from './tv/tiles';

const keyOf = ({ title, type, liveKey }: ContinueItem) => `${type}:${liveKey ?? title}`;

export class ContinueCards {
	#gone = $state.raw(new Set<string>());
	#kept: KeptFromFriends;

	constructor(kept: KeptFromFriends) {
		this.#kept = kept;
	}

	left = (items: ContinueItem[]) => {
		// A title the server list no longer has isn't still "just removed": if it comes back later, show it.
		const present = new Set(items.map(keyOf));
		for (const key of this.#gone) if (!present.has(key)) this.#gone.delete(key);
		return items.filter((item) => !this.#gone.has(keyOf(item)));
	};

	/** Off the row, at once; back again when that didn't work. */
	async #off(item: ContinueItem) {
		this.#gone = new Set([...this.#gone, keyOf(item)]);
		const { path, method } = offContinue(item);
		if (await saveAndShow(path, {}, method)) return;
		this.#gone = new Set([...this.#gone].filter((one) => one !== keyOf(item)));
	}

	menu(item: ContinueItem, href: string): MenuItem[] {
		const { title, type, entryId, tmdbId, needsRelease } = item;
		const known = canComplete(item);
		const link = tmdbId ? { source: 'tmdb', id: `${type}:${tmdbId}` } : null;
		const details = entryId ? `/entry/${entryId}` : link && withBack(`/title/tmdb/${encodeURIComponent(link.id)}`, page.url.pathname + page.url.search);
		// (Someone else's own list doesn't count rewatches.)
		const again = entryId && item.entryStatus === 'completed' && !page.data.playbackProfile;
		const seen = async () => {
			const { path, body, method } = completeStarted({ ...item, link });
			if (await (again ? save('/api/entries', { id: entryId, action: 'rewatch' }, 'PATCH') : save(path, body, method))) await this.#off(item);
		};
		return [
			{ label: needsRelease ? 'Choose release' : 'Resume', run: () => void goto(href) },
			...(details ? [{ label: 'View details', run: () => void goto(details) }] : []),
			...(known ? [{ label: 'Search in Browse', run: () => void goto(`/browse?q=${encodeURIComponent(title)}`) }] : []),
			'-',
			...(item.newEpisode ? [{ label: 'Dismiss new episode', run: () => void saveAndShow('/api/watch/caught-up', { title, dismiss: true }) }] : []),
			...(known ? [{ label: again ? 'Rewatched +1' : 'Mark completed', run: () => void seen() }] : []),
			this.#kept.line(title, link && `tmdb:${link.id}`),
			'-',
			{ label: 'Remove from Continue watching', danger: true, run: () => void this.#off(item) }
		];
	}
}
