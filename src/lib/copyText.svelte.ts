import { notice } from './save.svelte';

/**
 * Copies `text`. False when it couldn't, which is said at the bottom of the window. A phone that opens Catalog over the
 * house's Wi-Fi (plain http) isn't given `navigator.clipboard`: there it goes the old way, through a box nobody sees.
 */
export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		const before = document.activeElement;
		const box = document.createElement('textarea');
		box.value = text;
		// (No keyboard comes up for a box that can't be typed in, and an iPhone doesn't zoom in on letters this size.)
		box.readOnly = true;
		box.style.cssText = 'position: fixed; top: 0; opacity: 0; font-size: 16px';
		document.body.append(box);
		box.select();
		box.setSelectionRange(0, text.length);
		const copied = document.execCommand('copy');
		box.remove();
		if (before instanceof HTMLElement) before.focus({ preventScroll: true });
		if (!copied) notice.last = { problem: "Couldn't copy it." };
		return copied;
	}
}

/** For a button that says so for a moment: `{copier.done ? 'Copied' : 'Copy'}`. */
export class Copier {
	done = $state(false);
	#timer: ReturnType<typeof setTimeout> | undefined;

	async copy(text: string) {
		this.done = await copyText(text);
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => (this.done = false), 1800);
	}
}
