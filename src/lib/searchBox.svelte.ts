import { onDestroy, untrack } from 'svelte';
import { afterNavigate } from '$app/navigation';
import { navigating, page } from '$app/state';

/** Typed this soon after the last search (ms), it's still the same one. */
const SAME_SEARCH = 2500;

/**
 * A box that searches its page as you type (the library's, Browse's), once typing pauses. `search` is told the words,
 * and whether they carry on the search before them: such a one isn't a step of its own for Back, which goes from
 * search to search and not through every few letters. Nothing is searched any more on the way to another page.
 */
export class SearchBox {
	text = $state('');
	box = $state<HTMLInputElement | null>(null);
	#timer: ReturnType<typeof setTimeout> | undefined;
	#last = 0;
	#shown: () => string;
	#search: (words: string, carriesOn: boolean) => void;

	/** `shown`: the search the page is showing. */
	constructor(shown: () => string, search: (words: string, carriesOn: boolean) => void) {
		this.#shown = shown;
		this.#search = search;
		this.text = untrack(shown);
		// Not while it's being typed in: a slower, older search coming back (or the space the server trims off
		// the end) would take away letters typed since.
		$effect(() => {
			const words = shown();
			if (this.box && document.activeElement !== this.box) this.text = words;
		});
		afterNavigate(({ type }) => {
			if (type !== 'popstate') return;
			clearTimeout(this.#timer);
			this.#last = 0;
			this.text = shown();
		});
		onDestroy(() => clearTimeout(this.#timer));
	}

	typed = () => {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(this.#now, 180);
	};

	#now = () => {
		clearTimeout(this.#timer);
		if (navigating.to && (navigating.type === 'popstate' || navigating.to.route.id !== page.route.id)) return;
		const carriesOn = Date.now() - this.#last < SAME_SEARCH;
		this.#last = Date.now();
		this.#search(this.text, carriesOn);
	};

	/** Enter searches at once, without waiting for the pause. */
	key = (event: KeyboardEvent) => {
		if (event.key === 'Enter' && this.text.trim() !== this.#shown()) this.#now();
	};

	/** "/" anywhere on the page goes to the box. */
	slash = (event: KeyboardEvent) => {
		if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
		if ((document.activeElement as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')) return;
		event.preventDefault();
		this.box?.focus();
		this.box?.select();
	};
}
