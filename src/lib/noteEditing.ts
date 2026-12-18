/*
 * The notes editor's helpers (NoteEditor.svelte): finding links in text, cleaning what's pasted, what's put right
 * as you type, and remembering where the caret was for undo.
 */
import { isNoteColor } from './noteColors';

/* ------------------------------------------------ links */

/** An address with http(s):// or www., an email address, or a bare one like example.com/page. */
const LINK =
	/\b(?:https?:\/\/|www\.)[^\s<>"​]+|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|io|gg|tv|app|dev|edu|gov)\b(?:\/[^\s<>"​]*)?/gi;

/** The sentence's own punctuation after an address isn't part of it, nor a bracket it didn't open. */
function trimmed(address: string): string {
	for (;;) {
		const last = address.at(-1)!;
		if (/[.,;:!?'*_~…’”]/.test(last)) address = address.slice(0, -1);
		else if (last === ')' && !address.includes('(')) address = address.slice(0, -1);
		else if (last === ']' && !address.includes('[')) address = address.slice(0, -1);
		else return address;
	}
}

/** What a typed address leads to: "example.com" → "https://example.com", an email address → "mailto:…". */
export function hrefFor(address: string): string {
	const typed = address.trim();
	if (/^(?:https?:\/\/|mailto:)/i.test(typed)) return typed;
	if (/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(typed)) return `mailto:${typed}`;
	return `https://${typed}`;
}

export function linksIn(text: string): { start: number; end: number; href: string }[] {
	return [...text.matchAll(LINK)].flatMap((match) => {
		const address = trimmed(match[0]);
		// ("https://" alone, or "www.".)
		if (!/[^/:]\.[^/.]|localhost|:\/\/[^/]/i.test(address)) return [];
		return [{ start: match.index, end: match.index + address.length, href: hrefFor(address) }];
	});
}

/** The whole text is one address. */
export const isOneLink = (text: string): boolean => {
	const found = linksIn(text.trim());
	return found.length === 1 && found[0].start === 0 && found[0].end === text.trim().length;
};

/** Not inside these: a link already, code, and one whose link was taken off by hand. */
const NOT_IN = 'a, code, pre, .nolink';

/** Makes the addresses in one piece of text links. A caret in or after it stays where it is. */
export function linkText(node: Text): boolean {
	if (node.parentElement?.closest(NOT_IN)) return false;
	const found = linksIn(node.data);
	// (From the last one back, so the earlier places still count.)
	for (const { start, end, href } of found.reverse()) {
		const range = document.createRange();
		range.setStart(node, start);
		range.setEnd(node, end);
		const link = document.createElement('a');
		link.setAttribute('href', href);
		range.surroundContents(link);
	}
	return found.length > 0;
}

/** Every address on the page. True when there was one. */
export function linkAll(root: HTMLElement): boolean {
	const texts: Text[] = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) texts.push(walker.currentNode as Text);
	return texts.map(linkText).some(Boolean);
}

/* ------------------------------------------------ as you type */

/** What's put right when a space follows it, as in a document. */
const TYPED: [RegExp, string][] = [
	[/(?<=[\p{L}\p{N}"”')\s])--$/u, '—'],
	[/(?<=^|\s)<->$/, '↔'],
	[/(?<=^|\s)->$/, '→'],
	[/(?<=^|\s)<-$/, '←'],
	[/(?<=^|\s)=>$/, '⇒'],
	[/(?<!\.)\.\.\.$/, '…'],
	[/\(c\)$/i, '©'],
	[/\(r\)$/i, '®'],
	[/\(tm\)$/i, '™']
];

/** "...", "->" and the like at the end of `text`: how much of it goes, and what comes instead. */
export function putRight(text: string): { length: number; instead: string } | null {
	for (const [pattern, instead] of TYPED) {
		const match = text.match(pattern);
		if (match) return { length: match[0].length, instead };
	}
	return null;
}

/** **bold**, ~~struck~~ or `code` just finished at the end of `text`. */
export function markedUp(text: string): { length: number; words: string; tag: 'b' | 's' | 'code' } | null {
	const bold = text.match(/(?<!\*)\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/);
	if (bold) return { length: bold[0].length, words: bold[1], tag: 'b' };
	const struck = text.match(/(?<!~)~~([^\s~](?:[^~]*[^\s~])?)~~$/);
	if (struck) return { length: struck[0].length, words: struck[1], tag: 's' };
	const code = text.match(/(?<!`)`([^`]+)`$/);
	if (code) return { length: code[0].length, words: code[1], tag: 'code' };
	return null;
}

/* ------------------------------------------------ pasting */

const KEPT = new Set(['p', 'div', 'br', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'sub', 'sup', 'code']);
const BLOCKS = /^(?:p|div|h[1-6]|li|td|th|blockquote)$/;
/** Gone with everything in them. */
const DROPPED = new Set(['script', 'style', 'head', 'meta', 'title', 'link', 'noscript', 'template', 'iframe', 'object', 'embed', 'svg', 'canvas', 'video', 'audio', 'button', 'select', 'textarea', 'input']);

export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * What's copied from a web page, Word or Google Docs, with its headings, lists, tables, links, bold and so on, and
 * without its fonts, sizes and colors (black text from a white page can't be read on a dark one).
 */
export function cleanPaste(html: string): string {
	const page = new DOMParser().parseFromString(html, 'text/html');
	// Catalog's headings start at h2 (the note's title is the h1): a page that uses h1 moves down one.
	const down = page.body.querySelector('h1') ? 1 : 0;

	function inside(node: Node): string {
		return [...node.childNodes].map(one).join('');
	}

	function one(node: Node): string {
		if (node.nodeType === Node.TEXT_NODE) return escapeHtml((node as Text).data);
		if (!(node instanceof HTMLElement) || DROPPED.has(node.localName)) return '';
		const style = node.style;
		let tag = node.localName;
		if (/^h[1-6]$/.test(tag)) tag = `h${Math.min(4, Math.max(2, Number(tag[1]) + down))}`;
		if (tag === 'br') return '<br>';
		if (tag === 'hr') return '<hr>';
		if (tag === 'img') {
			const src = node.getAttribute('src') ?? '';
			return /^(?:https?:|data:image\/|\/media\/)/i.test(src) ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(node.getAttribute('alt') ?? '')}">` : '';
		}

		let words = inside(node);
		const block = BLOCKS.test(tag);
		if (!block && words.trim()) {
			// (Google Docs wraps everything in a <b> that says it isn't bold.)
			const weight = style.fontWeight;
			const heading = node.closest('h1, h2, h3, h4, h5, h6, th');
			const bold = weight ? weight === 'bold' || weight === 'bolder' || Number(weight) >= 600 : tag === 'b' || tag === 'strong';
			const line = `${style.textDecoration} ${style.textDecorationLine}`;
			if (bold && !heading) words = `<b>${words}</b>`;
			if (style.fontStyle ? style.fontStyle === 'italic' : tag === 'i' || tag === 'em') words = `<i>${words}</i>`;
			// (A link's own underline isn't one.)
			if (!node.closest('a') && !node.querySelector('a') && (tag === 'u' || /underline/.test(line))) words = `<u>${words}</u>`;
			if (tag === 's' || tag === 'strike' || tag === 'del' || /line-through/.test(line)) words = `<s>${words}</s>`;
			const colors = [isNoteColor(style.color) && `color: ${style.color}`, isNoteColor(style.backgroundColor) && `background-color: ${style.backgroundColor}`].filter(Boolean);
			if (colors.length) words = `<span style="${colors.join('; ')}">${words}</span>`;
		}
		if (tag === 'a') {
			const href = node.getAttribute('href') ?? '';
			return /^(?:https?:|mailto:)/i.test(href) && words.trim() ? `<a href="${escapeHtml(href)}">${words}</a>` : words;
		}
		if (!KEPT.has(tag)) return words;
		// A list item's own paragraph would put a gap after every line.
		if ((tag === 'p' || tag === 'div') && node.parentElement?.localName === 'li') return words;

		const more: string[] = [];
		if (block && /^(?:center|right|justify)$/.test(style.textAlign)) more.push(`style="text-align: ${style.textAlign}"`);
		if (tag === 'ul' && node.classList.contains('checks')) more.push('class="checks"');
		if (tag === 'li' && node.classList.contains('done')) more.push('class="done"');
		if (tag === 'ol' && Number(node.getAttribute('start')) > 1) more.push(`start="${Number(node.getAttribute('start'))}"`);
		for (const span of ['colspan', 'rowspan']) if ((tag === 'td' || tag === 'th') && Number(node.getAttribute(span)) > 1) more.push(`${span}="${Number(node.getAttribute(span))}"`);
		return `<${[tag, ...more].join(' ')}>${words}</${tag}>`;
	}

	return inside(page.body).trim();
}

/* ------------------------------------------------ where the caret is, for undo */

/** The way down to the caret: which child of each element, then the place in the text. */
export function caretPath(root: HTMLElement): number[] | null {
	const selection = getSelection();
	if (!selection?.rangeCount) return null;
	const { endContainer, endOffset } = selection.getRangeAt(0);
	if (!root.contains(endContainer)) return null;
	const path = [endOffset];
	for (let node: Node = endContainer; node !== root; node = node.parentNode!) path.unshift([...node.parentNode!.childNodes].indexOf(node as ChildNode));
	return path;
}

export function putCaret(root: HTMLElement, path: number[] | null): void {
	const range = document.createRange();
	let node: Node = root;
	for (const step of (path ?? []).slice(0, -1)) {
		const next = node.childNodes[step];
		if (!next) break;
		node = next;
	}
	const most = node.nodeType === Node.TEXT_NODE ? (node as Text).length : node.childNodes.length;
	range.setStart(node, path ? Math.min(path.at(-1)!, most) : most);
	range.collapse(true);
	const selection = getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
}
