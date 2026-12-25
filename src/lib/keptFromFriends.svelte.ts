import type { MenuItem } from './ContextMenu.svelte';
import { hiddenMarks } from './hiddenTitles';
import { hideFromFriends } from './save.svelte';

/** "Hide from friends" on a page of cards. `marks`: what's kept from them already, as the page's load sends it (hiddenTokensFor). */
export class KeptFromFriends {
	#marks: string[];

	constructor(marks: () => string[]) {
		this.#marks = $derived(marks());
	}

	/** Its line in a card's menu. `key`: "tmdb:movie:550", when it's known which title it is. */
	line(title: string, key?: string | null): MenuItem {
		const own = hiddenMarks(title, key);
		const hidden = own.some((mark) => this.#marks.includes(mark));
		return { label: hidden ? 'Show to friends' : 'Hide from friends', run: () => void this.#set(title, key, own, !hidden) };
	}

	async #set(title: string, key: string | null | undefined, own: string[], hidden: boolean) {
		const before = this.#marks;
		this.#marks = [...before.filter((mark) => !own.includes(mark)), ...(hidden ? own : [])];
		if (!(await hideFromFriends(title, key, hidden))) this.#marks = before;
	}
}
