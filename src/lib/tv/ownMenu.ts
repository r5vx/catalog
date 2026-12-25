import type { Attachment } from 'svelte/attachments';

/** One line of the ☰ menu (TvMenu.svelte). The page is asked for again after it, unless `run` gives null (it didn't work). */
export type TvAction = { label: string; run: () => Promise<unknown> };

const menus = new WeakMap<Element, () => TvAction[]>();

/** What the remote's ☰ offers on something that's only on its own page: `data-tv-menu="" {@attach tvMenu(() => [...])}`. */
export const tvMenu = (actions: () => TvAction[]): Attachment => (element) => {
	menus.set(element, actions);
};
export const ownMenu = (element: Element) => menus.get(element)?.();
