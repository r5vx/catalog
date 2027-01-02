<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { askText, confirmAction } from '$lib/confirm.svelte';
	import FindBar from '$lib/FindBar.svelte';
	import NoteIcon from '$lib/NoteIcon.svelte';
	import { HIGHLIGHTS, NO_COLOR, NO_HIGHLIGHT, TEXT_COLORS } from '$lib/noteColors';
	import { caretPath, cleanPaste, escapeHtml, hrefFor, isOneLink, linkAll, linksIn, linkText, markedUp, putCaret, putRight } from '$lib/noteEditing';
	import '$lib/noteBody.css';
	import { keepPicture } from '$lib/keepPicture';

	type Props = {
		initialTitle: string;
		initialBody: string;
		onsave: (title: string, body: string) => Promise<void>;
		/** Must finish before the page changes, so it can't be the async onsave. False when it didn't save. */
		onleave: (title: string, body: string, unloading: boolean) => boolean;
	};

	let { initialTitle, initialBody, onsave, onleave }: Props = $props();
	// (Once: the page's data asked for again, as a new online status does, put the last saved text back over
	// what was just typed.)
	const startBody = untrack(() => initialBody);
	let dirty = false;
	export const unsaved = () => dirty;
	let editedThisVisit = false;
	let rerouting = false;

	/** False when what's written couldn't be saved. */
	function saveBeforeLeaving(unloading: boolean): boolean {
		if (!dirty || !editor) return true;
		clearTimeout(timer);
		if (onleave(title, editor.innerHTML, unloading)) dirty = false;
		else tryAgainSoon();
		return !dirty;
	}

	/** Catalog isn't answering: going on throws away what was written since the last save. */
	const leaveAnyway = () =>
		confirmAction({
			title: "This note isn't saved yet",
			message: "Catalog isn't answering. What you wrote since the last save is lost if you leave now.",
			confirmLabel: 'Leave anyway',
			cancelLabel: 'Stay'
		});

	// Leaving straight after typing showed a stale notes list and could drop the last edit.
	beforeNavigate((nav) => {
		if (rerouting) return;
		// Forms (lock, unlock) and back/forward must go ahead as they are, so they just save first.
		if (nav.willUnload || !nav.to || (nav.type !== 'link' && nav.type !== 'goto')) {
			if (!saveBeforeLeaving(nav.willUnload) && nav.to) nav.cancel();
			return;
		}
		if (!editedThisVisit) return;
		// Hovering the link has usually preloaded the next page already — from before this edit.
		nav.cancel();
		rerouting = true;
		const target = nav.to.url;
		(async () => {
			let saved = await save();
			// (Typed on while it was saving: once more.)
			if (saved && dirty) saved = await save();
			if (!saved && !(await leaveAnyway())) {
				rerouting = false;
				return;
			}
			await goto(target, { invalidateAll: true });
		})();
	});

	let title = $state(untrack(() => initialTitle));
	let editor = $state<HTMLDivElement | null>(null);
	let finder = $state<FindBar | null>(null);
	let status = $state('');

	/** Closing Find leaves the caret on the match you were on, ready to type there. */
	function afterFind(current: Range | null) {
		if (!current || !editor) return;
		editor.focus({ preventScroll: true });
		getSelection()?.removeAllRanges();
		getSelection()?.addRange(current);
	}
	let uploading = $state(false);
	let resizingImg = $state<HTMLImageElement | null>(null);
	let resizeStartX = 0;
	let resizeStartW = 0;
	let isResizing = false;

	let timer: ReturnType<typeof setTimeout>;

	/** What the page said, and where the caret was. */
	type Step = { html: string; caret: number[] | null };
	let undoStack: Step[] = [];
	let redoStack: Step[] = [];
	let lastSnapshot: Step = { html: startBody, caret: null };
	let undoTimer: ReturnType<typeof setTimeout>;

	onMount(() => {
		if (!editor) return;
		// Addresses in pages written before links were made by themselves.
		linkAll(editor);
		lastSnapshot = { html: editor.innerHTML, caret: null };
		countWords();
	});
	// Typing near the top of a long page (a picture on the next line makes it long): the browser
	// scrolls the caret into view, and without room for the sticky toolbar it sat hidden under it.
	onMount(() => {
		const root = document.documentElement;
		root.classList.add('note-editing');
		return () => root.classList.remove('note-editing');
	});

	function pushUndoState() {
		clearTimeout(undoTimer);
		const now = { html: editor?.innerHTML ?? '', caret: editor && caretPath(editor) };
		if (now.html === lastSnapshot.html) {
			if (now.caret) lastSnapshot.caret = now.caret;
			return;
		}
		undoStack.push(lastSnapshot);
		lastSnapshot = now;
		redoStack = [];
		if (undoStack.length > 100) undoStack.shift();
	}

	function scheduleUndoSnapshot() {
		clearTimeout(undoTimer);
		undoTimer = setTimeout(() => {
			pushUndoState();
			countWords();
		}, 400);
	}

	function show(step: Step) {
		if (!editor) return;
		lastSnapshot = step;
		editor.innerHTML = step.html;
		resizingImg = null;
		linkCard = null;
		editor.focus({ preventScroll: true });
		putCaret(editor, step.caret);
		queueSave();
		countWords();
		readState();
	}

	function customUndo() {
		pushUndoState();
		const step = undoStack.pop();
		if (!step) return;
		redoStack.push(lastSnapshot);
		show(step);
	}

	function customRedo() {
		const step = redoStack.pop();
		if (!step) return;
		undoStack.push(lastSnapshot);
		show(step);
	}

	let words = $state(0);
	function countWords() {
		words = editor?.innerText.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
	}

	function queueSave() {
		status = 'Unsaved';
		dirty = true;
		editedThisVisit = true;
		edits++;
		clearTimeout(timer);
		timer = setTimeout(save, 900);
	}

	let edits = 0;

	/** Kept trying until it's saved, so a moment without Catalog's server costs nothing. */
	function tryAgainSoon() {
		status = "Couldn't save. Trying again…";
		clearTimeout(timer);
		timer = setTimeout(save, 4000);
	}

	onDestroy(() => {
		clearTimeout(timer);
		clearTimeout(undoTimer);
	});

	/** False when it couldn't be saved. */
	async function save(): Promise<boolean> {
		clearTimeout(timer);
		// (No editor: the page is gone, and "nothing" would be saved over what's there.)
		if (!dirty || !editor) return true;
		status = 'Saving…';
		const saving = edits;
		try {
			await onsave(title, editor.innerHTML);
			// Still "dirty" until confirmed, so leaving mid-save saves again rather than racing it.
			if (saving === edits) dirty = false;
			status = 'Saved';
			return true;
		} catch {
			tryAgainSoon();
			return false;
		}
	}

	/**
	 * execCommand is officially deprecated, but it is still the only thing every
	 * browser implements for rich text in a contenteditable, and it handles
	 * selections and undo correctly. The replacement isn't finished anywhere.
	 */
	function run(command: string, value?: string) {
		editor?.focus();
		pushUndoState();
		document.execCommand(command, false, value);
		changed();
	}

	/** After any change that isn't typing: saved soon, its own step for Ctrl+Z, the toolbar up to date. */
	function changed() {
		pushUndoState();
		queueSave();
		countWords();
		readState();
	}

	/* ------------------------------------------------ the toolbar: what's on where the caret is */

	const STYLES = [
		{ tag: 'div', name: 'Normal text' },
		{ tag: 'h2', name: 'Heading 1' },
		{ tag: 'h3', name: 'Heading 2' },
		{ tag: 'h4', name: 'Heading 3' },
		{ tag: 'blockquote', name: 'Quote' },
		{ tag: 'pre', name: 'Code block' }
	];
	let on = $state({ bold: false, italic: false, underline: false, strike: false, code: false, list: '', align: 'left', block: 'div', table: false, link: false });

	/** The element the caret is in. */
	function caretElement(): Element | null {
		const node = getSelection()?.anchorNode;
		if (!node || !editor?.contains(node)) return null;
		return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
	}
	const caretIn = (selector: string) => {
		const found = caretElement()?.closest(selector);
		return found && found !== editor && editor?.contains(found) ? (found as HTMLElement) : null;
	};

	function readState() {
		const at = caretElement();
		if (!at) return;
		const list = caretIn('ul, ol');
		const align = getComputedStyle(at).textAlign;
		on = {
			bold: document.queryCommandState('bold'),
			italic: document.queryCommandState('italic'),
			underline: document.queryCommandState('underline'),
			strike: document.queryCommandState('strikeThrough'),
			code: Boolean(caretIn('code')),
			list: !list ? '' : list.localName === 'ol' ? 'numbers' : list.classList.contains('checks') ? 'checks' : 'bullets',
			align: align === 'center' || align === 'right' ? align : 'left',
			block: caretIn('h2, h3, h4, blockquote, pre')?.localName ?? 'div',
			table: Boolean(caretIn('table')),
			link: Boolean(caretIn('a'))
		};
	}

	/** The open menu under the toolbar, and where. */
	let menu = $state<{ name: 'style' | 'color' | 'marker' | 'table'; x: number; y: number } | null>(null);
	function openMenu(name: NonNullable<typeof menu>['name'], event: MouseEvent) {
		if (menu?.name === name) return void (menu = null);
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		menu = { name, x: Math.max(8, Math.min(box.left, innerWidth - 232)), y: box.bottom + 5 };
	}
	function closeMenus(event: PointerEvent) {
		const at = event.target as HTMLElement;
		if (menu && !at.closest('.menu, .toolbar')) menu = null;
		if (linkCard && !at.closest('.link-card')) linkCard = null;
	}

	function setBlock(tag: string) {
		menu = null;
		// (A quote is put around the line: it has to come off first.)
		if (caretIn('blockquote') && tag !== 'blockquote') {
			editor?.focus();
			document.execCommand('outdent');
		}
		run('formatBlock', tag);
	}

	function setColor(kind: 'foreColor' | 'hiliteColor', value: string) {
		menu = null;
		editor?.focus();
		pushUndoState();
		// As a style rather than the old <font> tag. Off again after: bold and the rest stay plain tags.
		document.execCommand('styleWithCSS', false, 'true');
		document.execCommand(kind, false, value);
		document.execCommand('styleWithCSS', false, 'false');
		changed();
	}

	function toggleCode() {
		const selection = getSelection();
		if (!editor || !selection?.rangeCount) return;
		editor.focus();
		pushUndoState();
		const code = caretIn('code');
		if (code) code.replaceWith(...code.childNodes);
		else if (!selection.isCollapsed) document.execCommand('insertHTML', false, `<code>${escapeHtml(selection.toString())}</code>`);
		changed();
	}

	/** Bullets, numbers or checkboxes; the one that's on already turns the list off. */
	function setList(kind: 'bullets' | 'numbers' | 'checks') {
		editor?.focus();
		pushUndoState();
		const list = caretIn('ul, ol');
		if (kind === 'numbers') document.execCommand('insertOrderedList');
		else if (list?.localName === 'ul' && on.list !== kind) {
			list.classList.toggle('checks', kind === 'checks');
			if (kind === 'bullets') for (const line of list.querySelectorAll('li.done')) line.classList.remove('done');
		} else {
			document.execCommand('insertUnorderedList');
			if (kind === 'checks') caretIn('ul')?.classList.add('checks');
		}
		changed();
	}

	/* ------------------------------------------------ links */

	let linkCard = $state<{ link: HTMLAnchorElement; x: number; y: number } | null>(null);

	function showLink(link: HTMLAnchorElement) {
		const box = link.getBoundingClientRect();
		const page = editor!.parentElement!.getBoundingClientRect();
		linkCard = { link, x: Math.max(0, Math.min(box.left - page.left, page.width - 300)), y: box.bottom - page.top + 6 };
	}

	const openLink = (link: HTMLAnchorElement) => window.open(link.href, '_blank', 'noopener');

	/** Ctrl+K: a link on what's selected, the one the caret is in, or a new one. */
	async function editLink(existing: HTMLAnchorElement | null = caretIn('a') as HTMLAnchorElement | null) {
		const selection = getSelection();
		if (!editor || !selection) return;
		if (!selection.rangeCount || !editor.contains(selection.anchorNode)) {
			editor.focus();
			putCaret(editor, null);
		}
		const range = selection.getRangeAt(0).cloneRange();
		linkCard = null;
		const typed = await askText({ title: 'Link', value: existing?.getAttribute('href') ?? '', placeholder: 'https://', confirmLabel: 'Save', maxLength: 2000 });
		if (!typed?.trim()) return;
		await tick();
		const href = hrefFor(typed);
		editor.focus({ preventScroll: true });
		selection.removeAllRanges();
		selection.addRange(range);
		pushUndoState();
		if (existing) {
			// An address shown as itself changes with it.
			if (hrefFor(existing.textContent ?? '') === existing.getAttribute('href')) existing.textContent = typed.trim();
			existing.setAttribute('href', href);
		} else if (range.collapsed) document.execCommand('insertHTML', false, `<a href="${escapeHtml(href)}">${escapeHtml(typed.trim())}</a>`);
		else document.execCommand('createLink', false, href);
		changed();
	}

	function removeLink(link: HTMLAnchorElement) {
		linkCard = null;
		pushUndoState();
		// (Marked, or opening the page again would make it a link again.)
		const plain = document.createElement('span');
		plain.className = 'nolink';
		plain.append(...link.childNodes);
		link.replaceWith(plain);
		changed();
	}

	/* ------------------------------------------------ tables */

	let size = $state({ rows: 0, columns: 0 });

	function addTable(rows: number, columns: number) {
		menu = null;
		const row = `<tr>${'<td><br></td>'.repeat(columns)}</tr>`;
		run('insertHTML', `<table data-new><tbody>${row.repeat(rows)}</tbody></table><div><br></div>`);
		const table = editor?.querySelector('table[data-new]');
		table?.removeAttribute('data-new');
		const first = table?.querySelector('td');
		if (first) intoCell(first);
	}

	function intoCell(cell: Element) {
		const range = document.createRange();
		range.selectNodeContents(cell);
		range.collapse(false);
		getSelection()?.removeAllRanges();
		getSelection()?.addRange(range);
		readState();
	}

	/** One more row or column after the caret's, or the caret's own taken away. */
	function changeTable(what: 'row' | 'column' | 'no-row' | 'no-column' | 'no-table') {
		const cell = caretIn('td, th') as HTMLTableCellElement | null;
		const row = cell?.parentElement as HTMLTableRowElement | null;
		const table = cell?.closest('table');
		if (!cell || !row || !table) return;
		pushUndoState();
		const at = cell.cellIndex;
		const blank = () => {
			const one = document.createElement('td');
			one.append(document.createElement('br'));
			return one;
		};
		if (what === 'row') {
			const next = document.createElement('tr');
			for (let i = 0; i < row.cells.length; i++) next.append(blank());
			row.after(next);
			intoCell(next.cells[at]);
		} else if (what === 'column') {
			for (const one of table.rows) (one.cells[Math.min(at, one.cells.length - 1)] ?? one).after(blank());
			intoCell(row.cells[at + 1]);
		} else if (what === 'no-row' && table.rows.length > 1) {
			const next = table.rows[row.rowIndex + 1] ?? table.rows[row.rowIndex - 1];
			row.remove();
			intoCell(next.cells[Math.min(at, next.cells.length - 1)]);
		} else if (what === 'no-column' && row.cells.length > 1) {
			for (const one of table.rows) one.cells[at]?.remove();
			intoCell(row.cells[Math.min(at, row.cells.length - 1)]);
		} else {
			const line = document.createElement('div');
			line.append(document.createElement('br'));
			table.replaceWith(line);
			intoCell(line);
		}
		changed();
	}

	/** Find's Replace. */
	function replaceFound(found: Range[], text: string) {
		pushUndoState();
		for (const range of found.reverse()) {
			range.deleteContents();
			if (text) range.insertNode(document.createTextNode(text));
		}
		editor?.normalize();
		changed();
	}

	async function upload(file: File) {
		uploading = true;
		status = 'Adding image…';
		const { url, problem } = await keepPicture(file);
		uploading = false;
		if (url) run('insertHTML', `<img src="${url}" alt="" />`);
		else status = problem;
	}

	/** Ctrl+Shift+V: the words alone. */
	let plainPaste = false;

	function onPaste(event: ClipboardEvent) {
		const wordsOnly = plainPaste;
		plainPaste = false;
		const html = wordsOnly ? '' : (event.clipboardData?.getData('text/html') ?? '');
		const text = event.clipboardData?.getData('text/plain') ?? '';
		const image = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));

		// (Word and spreadsheets put a picture of the text beside the text: the text is meant.)
		if (image && !text.trim()) {
			const file = image.getAsFile();
			if (file) {
				event.preventDefault();
				upload(file);
			}
			return;
		}
		if (!text && !html) return;
		event.preventDefault();
		pushUndoState();

		const picked = getSelection()?.toString() ?? '';
		const rich = html && !caretIn('pre, code') ? cleanPaste(html) : '';
		if (isOneLink(text) && picked.trim() && !picked.includes('\n') && !caretIn('pre, code')) {
			// An address pasted over words becomes their link.
			document.execCommand('createLink', false, hrefFor(text));
		} else if (/<(?!\/|br|div|p>)/.test(rich)) {
			document.execCommand('insertHTML', false, rich);
		} else {
			document.execCommand('insertText', false, text);
		}
		if (editor && linksIn(text).length) linkAll(editor);
		// (The paste is its own step for Ctrl+Z at once, not 400 ms later: owner, 2026-11-18, a
		// long pasted chain that Ctrl+Z wouldn't take back.)
		changed();
	}

	/** Dropped pictures go in where they were dropped, one after the other. */
	async function onDrop(event: DragEvent) {
		const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (!files.length) return;

		event.preventDefault();
		const there = document.caretRangeFromPoint?.(event.clientX, event.clientY);
		if (there && editor?.contains(there.startContainer)) {
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(there);
		}
		for (const file of files) await upload(file);
	}

	/**
	 * A clicked picture onto the clipboard as the picture itself, so it pastes into other apps.
	 * (Ctrl+C copied nothing: a clicked picture is marked, not selected like text.)
	 */
	async function copyImage(img: HTMLImageElement) {
		try {
			const canvas = document.createElement('canvas');
			canvas.width = img.naturalWidth;
			canvas.height = img.naturalHeight;
			canvas.getContext('2d')?.drawImage(img, 0, 0);
			const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
			if (!blob) throw new Error('no picture');
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
			status = 'Image copied';
		} catch {
			status = "Couldn't copy the image";
		}
	}

	function onKey(event: KeyboardEvent) {
		const mod = event.ctrlKey || event.metaKey;
		if (mod && event.key.toLowerCase() === 'c' && resizingImg && editor?.contains(resizingImg) && !getSelection()?.toString()) {
			event.preventDefault();
			void copyImage(resizingImg);
		}
		if (mod && event.key.toLowerCase() === 's') {
			event.preventDefault();
			save();
		}
		// (The title and Find have their own undo: Ctrl+Z there took back the last change in the note instead.)
		if ((event.target as HTMLElement).closest?.('input, textarea')) return;
		if (mod && event.key.toLowerCase() === 'z' && !event.shiftKey) {
			event.preventDefault();
			customUndo();
		}
		if (mod && (event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey))) {
			event.preventDefault();
			customRedo();
		}
	}

	/* --------------------------------------------------------------- lists, as you type */

	/** The line the caret is on: its block, and its text before and after the caret. */
	function caretLine() {
		const selection = getSelection();
		if (!editor || !selection?.rangeCount || !selection.isCollapsed) return null;
		const range = selection.getRangeAt(0);
		if (!editor.contains(range.startContainer)) return null;
		let block: Element | null =
			range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : (range.startContainer as Element);
		while (block && block !== editor && !/^(DIV|P|LI|H[1-6]|BLOCKQUOTE)$/.test(block.tagName)) block = block.parentElement;
		if (!block) return null;
		const before = document.createRange();
		before.selectNodeContents(block);
		before.setEnd(range.startContainer, range.startOffset);
		const after = document.createRange();
		after.selectNodeContents(block);
		after.setStart(range.startContainer, range.startOffset);
		const at = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : (range.startContainer as Element);
		return { block, before, after, inList: Boolean(at?.closest('li')) };
	}

	/** What a line starting with these and a space becomes. */
	const HEADINGS: Record<string, string> = { '#': 'h2', '##': 'h3', '###': 'h4', '>': 'blockquote' };
	const CHECK = /^\s*\[\s?\]$/;
	const BULLET = /^(\s*)([-*•])$/;
	const NUMBER = /^(\s*)(\d+)([.)])$/;
	const TYPED_BULLET = /^(\s*)([-*•])\s+(.*)$/s;
	const TYPED_NUMBER = /^(\s*)(\d+)([.)])\s+(.*)$/s;

	/**
	 * Lists the way Google Docs and Notes do them: "- " or "* " at the start of a line makes a
	 * bulleted list and "1. " a numbered one; Enter carries on to the next bullet or number
	 * (the browser does that within a list) and Enter on an empty one ends it; Tab and
	 * Shift+Tab move an item in and out. Lists typed out by hand before this (a line starting
	 * "3. ") carry on numbering too.
	 */
	function onEditorKey(event: KeyboardEvent) {
		if (event.isComposing || shortcut(event)) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;

		if (event.key === 'Tab' && caretIn('td, th') && !caretIn('li')) {
			event.preventDefault();
			const cells = [...caretIn('table')!.querySelectorAll('td, th')];
			const next = cells.indexOf(caretIn('td, th')!) + (event.shiftKey ? -1 : 1);
			if (cells[next]) intoCell(cells[next]);
			else if (!event.shiftKey) {
				changeTable('row');
				const row = caretIn('tr') as HTMLTableRowElement | null;
				if (row) intoCell(row.cells[0]);
			}
			return;
		}

		const line = caretLine();
		if (!line) return;

		if (event.key === 'Tab' && !line.inList) {
			event.preventDefault();
			if (!event.shiftKey) run('insertText', '\u2003');
			return;
		}

		if (event.key === 'Enter' && !event.shiftKey && caretIn('pre')) {
			// Code goes on in its block; Enter on an empty last line leaves it.
			event.preventDefault();
			const pre = caretIn('pre')!;
			pushUndoState();
			if (/(?:^|\n)$/.test(line.before.toString()) && !line.after.toString().trim() && pre.textContent?.trim()) {
				pre.textContent = pre.textContent.replace(/\n+$/, '');
				const next = document.createElement('div');
				next.append(document.createElement('br'));
				pre.after(next);
				intoCell(next);
			} else document.execCommand('insertLineBreak');
			changed();
			return;
		}

		if (event.key === 'Enter' && !event.shiftKey && !line.inList && caretIn('blockquote') && !line.block.textContent?.trim()) {
			event.preventDefault();
			run('outdent');
			return;
		}

		if (event.key === 'Enter' && !line.inList && /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.before.toString().trim()) && !line.after.toString().trim()) {
			event.preventDefault();
			pushUndoState();
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(line.before);
			document.execCommand('insertHTML', false, '<hr><div data-next><br></div>');
			const next = editor?.querySelector('[data-next]');
			next?.removeAttribute('data-next');
			if (next) intoCell(next);
			changed();
			return;
		}

		if (event.key === 'Tab' && line.inList) {
			event.preventDefault();
			run(event.shiftKey ? 'outdent' : 'indent');
			return;
		}

		if (event.key === ' ' && !line.inList) {
			const typed = line.before.toString();
			const bullet = typed.match(BULLET);
			const number = typed.match(NUMBER);
			const check = CHECK.test(typed);
			const heading = caretIn('pre, td, th') ? undefined : HEADINGS[typed.trim()];
			if ((!bullet && !number && !check && !heading) || caretIn('pre')) return;
			event.preventDefault();
			pushUndoState();
			// The marker goes; the line becomes a list item.
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(line.before);
			document.execCommand('delete');
			if (heading) {
				document.execCommand('formatBlock', false, heading);
				changed();
				return;
			}
			document.execCommand(number ? 'insertOrderedList' : 'insertUnorderedList');
			if (check) caretIn('ul')?.classList.add('checks');
			const start = number ? Number(number[2]) : 1;
			if (start > 1) caretIn('ol')?.setAttribute('start', String(start));
			changed();
			return;
		}

		if (event.key === 'Enter' && !event.shiftKey && !line.inList) {
			const typed = line.before.toString();
			const bullet = typed.match(TYPED_BULLET);
			const number = typed.match(TYPED_NUMBER);
			if ((!bullet && !number) || caretIn('pre')) return;
			event.preventDefault();
			pushUndoState();
			const rest = (bullet ? bullet[3] : number![4]).trim();
			if (!rest && !line.after.toString().trim()) {
				// Only the marker on the line: the list ends there, as in a document.
				const all = document.createRange();
				all.selectNodeContents(line.block);
				getSelection()?.removeAllRanges();
				getSelection()?.addRange(all);
				document.execCommand('delete');
			} else {
				document.execCommand('insertParagraph');
				const next = bullet ? `${bullet[1]}${bullet[2]} ` : `${number![1]}${Number(number![2]) + 1}${number![3]} `;
				document.execCommand('insertText', false, next);
			}
			changed();
		}
	}

	/** The keys Google Docs has. True when it was one. */
	function shortcut(event: KeyboardEvent): boolean {
		if (!(event.ctrlKey || event.metaKey) || event.getModifierState('AltGraph')) return false;
		const key = event.key.toLowerCase();
		const what =
			event.altKey && !event.shiftKey
				? { Digit0: () => setBlock('div'), Digit1: () => setBlock('h2'), Digit2: () => setBlock('h3'), Digit3: () => setBlock('h4') }[event.code]
				: event.shiftKey
					? {
							Digit7: () => setList('numbers'),
							Digit8: () => setList('bullets'),
							Digit9: () => setList('checks'),
							KeyX: () => run('strikeThrough'),
							KeyL: () => run('justifyLeft'),
							KeyE: () => run('justifyCenter'),
							KeyR: () => run('justifyRight')
						}[event.code]
					: ({ k: () => void editLink(), b: () => run('bold'), i: () => run('italic'), u: () => run('underline'), '\\': () => run('removeFormat'), ']': () => run('indent'), '[': () => run('outdent') } as Record<string, () => void>)[key];
		if (event.shiftKey && !event.altKey && key === 'v') plainPaste = true;
		if (!what) return false;
		event.preventDefault();
		what();
		return true;
	}

	/* ------------------------------------------------ put right as you type */

	/** Links, dashes, arrows, **bold**: what a document does by itself. Ctrl+Z takes back only that. */
	function asTyped(event: InputEvent) {
		if (!editor || event.isComposing) return;
		const selection = getSelection();

		if (event.inputType === 'insertParagraph') {
			// The address that ended the line before, and a new line of a checklist starts unticked.
			const line = caretLine()?.block;
			if (line?.matches('li.done') && !line.textContent?.trim()) line.classList.remove('done');
			// (A page's first line has no block of its own: it's bare text.)
			let above: Node | null | undefined = line?.previousSibling ?? (line === editor ? null : line?.parentElement?.previousSibling);
			// (Past Svelte's own marker comments and empty bits.)
			while (above && (above.nodeType === Node.COMMENT_NODE || !above.textContent?.trim()) && above.previousSibling) above = above.previousSibling;
			if (above && linksIn(above.textContent ?? '').length) {
				pushUndoState();
				if (above.nodeType === Node.TEXT_NODE ? linkText(above as Text) : linkAll(above as HTMLElement)) pushUndoState();
			}
			return;
		}

		const node = selection?.anchorNode;
		if (event.inputType !== 'insertText' || !event.data || node?.nodeType !== Node.TEXT_NODE || !selection?.isCollapsed) return;
		const text = node as Text;
		const typed = text.data.slice(0, selection.anchorOffset);

		if (/^[\s\u00a0]$/.test(event.data)) {
			if (caretIn('pre, code')) return;
			const before = typed.slice(0, -1);
			const better = putRight(before);
			if (better) {
				pushUndoState();
				const start = before.length - better.length;
				text.replaceData(start, better.length, better.instead);
				selection.collapse(text, start + better.instead.length + 1);
				pushUndoState();
			} else if (linksIn(before).at(-1)?.end === before.length || /[.,;:!?)\]]$/.test(before)) {
				pushUndoState();
				if (linkText(text)) pushUndoState();
			}
		} else if (/[*~`]$/.test(event.data)) {
			if (caretIn('pre, code')) return;
			const marked = markedUp(typed);
			if (!marked) return;
			pushUndoState();
			const range = document.createRange();
			range.setStart(text, typed.length - marked.length);
			range.setEnd(text, typed.length);
			range.deleteContents();
			const made = document.createElement(marked.tag);
			made.textContent = marked.words;
			// (An invisible mark after it, so typing goes on outside; it isn't saved.)
			const after = document.createTextNode('\u200b');
			range.insertNode(after);
			range.insertNode(made);
			selection.collapse(after, 1);
			pushUndoState();
		}
	}

	function onInput(event: Event) {
		asTyped(event as InputEvent);
		queueSave();
		scheduleUndoSnapshot();
		linkCard = null;
	}

	function onEditorClick(event: MouseEvent) {
		if (isResizing) return;
		const target = event.target as HTMLElement;
		editor?.querySelectorAll('img.img-selected').forEach(img => img.classList.remove('img-selected'));
		if (target.tagName === 'IMG') {
			target.classList.add('img-selected');
			resizingImg = target as HTMLImageElement;
		} else {
			resizingImg = null;
		}
		const link = target.closest('a');
		if (link && editor?.contains(link)) {
			event.preventDefault();
			if (event.ctrlKey || event.metaKey) openLink(link);
			else showLink(link);
			return;
		}
		// A checklist's box: the strip left of its line.
		const line = target.closest('ul.checks > li') as HTMLElement | null;
		if (line && target === line && event.clientX - line.getBoundingClientRect().left < 24) {
			pushUndoState();
			line.classList.toggle('done');
			changed();
		}
	}

	function startResize(event: MouseEvent | TouchEvent) {
		if (!resizingImg || !editor) return;
		event.preventDefault();
		isResizing = true;
		const clientX = 'touches' in event ? event.touches[0].clientX : event.clientX;
		resizeStartX = clientX;
		resizeStartW = resizingImg.offsetWidth;

		const img = resizingImg;
		const maxW = editor.clientWidth;

		function onMove(e: MouseEvent | TouchEvent) {
			const cx = 'touches' in e ? (e as TouchEvent).touches[0].clientX : (e as MouseEvent).clientX;
			const newW = Math.max(60, Math.min(maxW, resizeStartW + (cx - resizeStartX)));
			img.style.width = `${newW}px`;
			img.style.maxWidth = '100%';
		}
		function onEnd() {
			document.removeEventListener('mousemove', onMove);
			document.removeEventListener('mouseup', onEnd);
			document.removeEventListener('touchmove', onMove);
			document.removeEventListener('touchend', onEnd);
			setTimeout(() => { isResizing = false; }, 0);
			changed();
		}
		document.addEventListener('mousemove', onMove);
		document.addEventListener('mouseup', onEnd);
		document.addEventListener('touchmove', onMove);
		document.addEventListener('touchend', onEnd);
	}
</script>

<svelte:window onkeydown={onKey} onpointerdown={closeMenus} onscroll={() => (menu = null)} />
<svelte:document onselectionchange={readState} />

<div class="wrap">
	<input
		class="title"
		data-page-name
		bind:value={title}
		oninput={queueSave}
		onblur={save}
		placeholder="Untitled"
		aria-label="Page title"
	/>

	{#snippet tool(title: string, icon: Parameters<typeof NoteIcon>[1]['name'], press: () => void, isOn = false)}
		<button type="button" {title} aria-label={title} class:on={isOn} aria-pressed={isOn} onclick={press}><NoteIcon name={icon} /></button>
	{/snippet}

	<!-- (Pressing a button leaves what's selected in the note selected.) -->
	<!-- svelte-ignore a11y_interactive_supports_focus -->
	<div class="toolbar" role="toolbar" aria-label="Formatting" onmousedown={(event) => event.preventDefault()}>
		{@render tool('Undo (Ctrl+Z)', 'undo', customUndo)}
		{@render tool('Redo (Ctrl+Y)', 'redo', customRedo)}

		<span class="sep" aria-hidden="true"></span>

		<button type="button" class="wide" title="Text style" aria-haspopup="menu" aria-expanded={menu?.name === 'style'} onclick={(event) => openMenu('style', event)}>
			<span>{STYLES.find((style) => style.tag === on.block)?.name ?? 'Normal text'}</span><NoteIcon name="down" size={13} />
		</button>

		<span class="sep" aria-hidden="true"></span>

		<button type="button" title="Bold (Ctrl+B)" class:on={on.bold} onclick={() => run('bold')}><b>B</b></button>
		<button type="button" title="Italic (Ctrl+I)" class:on={on.italic} onclick={() => run('italic')}><i>I</i></button>
		<button type="button" title="Underline (Ctrl+U)" class:on={on.underline} onclick={() => run('underline')}><u>U</u></button>
		<button type="button" title="Strikethrough (Ctrl+Shift+X)" class:on={on.strike} onclick={() => run('strikeThrough')}><s>S</s></button>
		{@render tool('Code', 'code', toggleCode, on.code)}
		<button type="button" title="Text color" aria-haspopup="menu" aria-expanded={menu?.name === 'color'} onclick={(event) => openMenu('color', event)}><span class="color-a">A</span></button>
		<button type="button" title="Highlight" aria-label="Highlight" aria-haspopup="menu" aria-expanded={menu?.name === 'marker'} onclick={(event) => openMenu('marker', event)}><NoteIcon name="marker" /></button>

		<span class="sep" aria-hidden="true"></span>

		{@render tool('Checklist (Ctrl+Shift+9)', 'checks', () => setList('checks'), on.list === 'checks')}
		{@render tool('Bulleted list (Ctrl+Shift+8)', 'bullets', () => setList('bullets'), on.list === 'bullets')}
		{@render tool('Numbered list (Ctrl+Shift+7)', 'numbers', () => setList('numbers'), on.list === 'numbers')}
		{@render tool('Less indent', 'outdent', () => run('outdent'))}
		{@render tool('More indent', 'indent', () => run('indent'))}

		<span class="sep" aria-hidden="true"></span>

		{@render tool('Align left', 'left', () => run('justifyLeft'), on.align === 'left')}
		{@render tool('Center', 'center', () => run('justifyCenter'), on.align === 'center')}
		{@render tool('Align right', 'right', () => run('justifyRight'), on.align === 'right')}

		<span class="sep" aria-hidden="true"></span>

		{@render tool('Link (Ctrl+K)', 'link', () => void editLink(), on.link)}
		<button type="button" title="Table" aria-label="Table" class:on={on.table} aria-haspopup="menu" aria-expanded={menu?.name === 'table'} onclick={(event) => openMenu('table', event)}><NoteIcon name="table" /></button>
		{@render tool('Divider', 'divider', () => run('insertHorizontalRule'))}
		<label class="image-btn" title="Add an image">
			{#if uploading}…{:else}<Icon name="image" size={15} />{/if}
			<input
				type="file"
				accept="image/*"
				onchange={(e) => {
					const file = e.currentTarget.files?.[0];
					if (file) upload(file);
					e.currentTarget.value = '';
				}}
			/>
		</label>

		<button type="button" title="Clear formatting" aria-label="Clear formatting" onclick={() => run('removeFormat')}><NoteIcon name="clear" /></button>

		<span class="sep" aria-hidden="true"></span>

		<button type="button" title="Find in note (Ctrl+F)" aria-label="Find in note" onclick={() => finder?.show()}>
			<Icon name="search" size={15} />
		</button>

		<span class="status faint" aria-live="polite">{status}</span>
	</div>

	{#if menu}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="menu" style="left: {menu.x}px; top: {menu.y}px" onmousedown={(event) => event.preventDefault()}>
			{#if menu.name === 'style'}
				{#each STYLES as style (style.tag)}
					<button type="button" class="line {style.tag}" class:on={on.block === style.tag} onclick={() => setBlock(style.tag)}>{style.name}</button>
				{/each}
			{:else if menu.name === 'color'}
				<div class="swatches note-body">
					{#each TEXT_COLORS as color (color.value)}
						<button type="button" title={color.name} aria-label={color.name} onclick={() => setColor('foreColor', color.value)}><b style="color: {color.value}">A</b></button>
					{/each}
				</div>
				<button type="button" class="line" onclick={() => setColor('foreColor', NO_COLOR)}>No color</button>
			{:else if menu.name === 'marker'}
				<div class="swatches note-body">
					{#each HIGHLIGHTS as color (color.value)}
						<button type="button" title={color.name} aria-label={color.name} onclick={() => setColor('hiliteColor', color.value)}><span class="dab" style="background-color: {color.value}"></span></button>
					{/each}
				</div>
				<button type="button" class="line" onclick={() => setColor('hiliteColor', NO_HIGHLIGHT)}>No highlight</button>
			{:else if on.table}
				<button type="button" class="line" onclick={() => changeTable('row')}>Add a row</button>
				<button type="button" class="line" onclick={() => changeTable('column')}>Add a column</button>
				<button type="button" class="line" onclick={() => changeTable('no-row')}>Delete row</button>
				<button type="button" class="line" onclick={() => changeTable('no-column')}>Delete column</button>
				<button type="button" class="line" onclick={() => changeTable('no-table')}>Delete table</button>
			{:else}
				<div class="grid" role="presentation" onmouseleave={() => (size = { rows: 0, columns: 0 })}>
					{#each { length: 36 } as _, i (i)}
						{@const row = Math.floor(i / 6) + 1}
						{@const column = (i % 6) + 1}
						<button
							type="button"
							class:on={row <= size.rows && column <= size.columns}
							aria-label="{column} × {row}"
							onmouseenter={() => (size = { rows: row, columns: column })}
							onclick={() => addTable(row, column)}
						></button>
					{/each}
				</div>
				<p class="size">{size.rows ? `${size.columns} × ${size.rows}` : 'Table'}</p>
			{/if}
		</div>
	{/if}

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="page-wrap">
		<div
			class="page note-body"
			bind:this={editor}
			contenteditable="true"
			role="textbox"
			tabindex="0"
			aria-multiline="true"
			aria-label="Page contents"
			oninput={onInput}
			onblur={save}
			onpaste={onPaste}
			onkeydown={onEditorKey}
			ondrop={onDrop}
			ondragover={(e) => e.preventDefault()}
			onclick={onEditorClick}
		>
			{@html startBody}
		</div>
		{#if resizingImg}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle"
				style="top: {resizingImg.offsetTop + resizingImg.offsetHeight - 10}px; left: {resizingImg.offsetLeft + resizingImg.offsetWidth - 10}px;"
				onmousedown={startResize}
				ontouchstart={startResize}
			></div>
		{/if}
		{#if linkCard}
			{@const link = linkCard.link}
			<div class="link-card" style="left: {linkCard.x}px; top: {linkCard.y}px">
				<a href={link.href} target="_blank" rel="noreferrer" data-no-translate>{link.getAttribute('href')?.replace(/^(?:https?:\/\/|mailto:)/, '')}</a>
				<button type="button" title="Edit link" aria-label="Edit link" onclick={() => editLink(link)}><NoteIcon name="link" /></button>
				<button type="button" title="Remove link" aria-label="Remove link" onclick={() => removeLink(link)}><NoteIcon name="clear" /></button>
			</div>
		{/if}
	</div>

	<p class="hint faint">
		<span class="keys">Paste or drop images straight in. Saves as you type; Ctrl+S saves now; Ctrl+F finds.</span>
		<span class="touch">Saves as you type.</span>
		<span class="count">{words === 1 ? '1 word' : `${words} words`}</span>
	</p>
</div>

<FindBar bind:this={finder} root={editor} onclose={afterFind} onreplace={replaceFound} />

<style>
	.wrap {
		display: flex;
		flex-direction: column;
		gap: 0;
		/* Typing above a picture (the next line) makes the page taller; Chrome's scroll anchoring
		   kept the picture still by scrolling the words being typed up under the sticky toolbar.
		   No anchoring here: the caret stays in view and the toolbar never covers the line. */
		overflow-anchor: none;
	}

	.title {
		font-family: var(--display);
		font-size: clamp(1.55rem, 4vw, 2.5rem);
		font-weight: 600;
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: 14px 14px 0 0;
		padding: 14px clamp(14px, 3vw, 28px);
		width: 100%;
		color: var(--ink);
	}

	.title:focus {
		outline: 1px solid var(--accent);
		outline-offset: -2px;
	}

	/* Keeps the line being typed at below the sticky toolbar (and the top bar where there is one). */
	:global(html.note-editing) {
		scroll-padding-top: calc(var(--titlebar-h, 0px) + 96px);
	}
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 3px;
		padding: 6px clamp(8px, 2vw, 16px);
		background: var(--surface-2);
		border-inline: 1px solid var(--rule);
		position: sticky;
		top: var(--titlebar-h, 0px);
		z-index: 2;
	}

	.toolbar button,
	.image-btn {
		min-width: 30px;
		height: 30px;
		padding: 0 7px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: none;
		border: 1px solid transparent;
		border-radius: 3px;
		color: var(--ink-soft);
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.toolbar button:hover,
	.image-btn:hover {
		background: var(--surface-2);
		border-color: var(--rule-firm);
		color: var(--ink);
	}

	.toolbar button.on {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.toolbar .wide {
		min-width: 118px;
		justify-content: space-between;
		gap: 6px;
		white-space: nowrap;
	}

	.color-a {
		font-weight: 700;
		line-height: 1;
		border-bottom: 3px solid var(--accent);
	}

	.image-btn input {
		display: none;
	}

	/* The toolbar's menus: fixed, so the toolbar can scroll sideways on a phone without cutting them off. */
	.menu {
		position: fixed;
		z-index: 40;
		min-width: 150px;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 12px;
		box-shadow: var(--shadow);
	}

	.menu button {
		border: 0;
		background: none;
		color: var(--ink);
		cursor: pointer;
	}

	.menu .line {
		display: block;
		width: 100%;
		padding: 7px 12px;
		border-radius: 8px;
		text-align: left;
		font: 400 0.9rem var(--body);
	}

	.menu .line:hover,
	.menu .swatches button:hover {
		background: var(--surface-2);
	}

	.menu .line.on {
		color: var(--accent);
	}

	.menu .line.h2 { font-size: 1.25rem; font-weight: 700; }
	.menu .line.h3 { font-size: 1.08rem; font-weight: 700; }
	.menu .line.h4 { font-weight: 700; }
	.menu .line.blockquote { color: var(--ink-soft); border-left: 3px solid var(--accent); border-radius: 0 8px 8px 0; }
	.menu .line.pre { font-family: var(--mono); font-size: 0.84rem; }

	.swatches {
		display: grid;
		grid-template-columns: repeat(4, 36px);
		gap: 2px;
		margin-bottom: 4px;
	}

	.swatches button {
		height: 34px;
		border-radius: 8px;
		display: grid;
		place-items: center;
		font-size: 1rem;
	}

	.dab {
		width: 20px;
		height: 20px;
		border-radius: 5px;
		border: 1px solid var(--rule-firm);
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(6, 24px);
		gap: 3px;
		padding: 4px;
	}

	.grid button {
		height: 24px;
		padding: 0;
		border: 1px solid var(--rule-firm);
		border-radius: 4px;
	}

	.grid button.on {
		background: var(--accent-bg);
		border-color: var(--accent);
	}

	.size {
		margin: 4px 0 2px;
		text-align: center;
		font-size: 0.8rem;
		color: var(--ink-soft);
	}

	.link-card {
		position: absolute;
		z-index: 4;
		display: flex;
		align-items: center;
		gap: 2px;
		max-width: 300px;
		padding: 4px 5px 4px 12px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 10px;
		box-shadow: var(--shadow);
		font-size: 0.86rem;
	}

	.link-card a {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: color-mix(in srgb, rgb(45 125 235) 72%, var(--ink));
	}

	.link-card button {
		flex: none;
		width: 30px;
		height: 30px;
		display: grid;
		place-items: center;
		border: 0;
		border-radius: 6px;
		background: none;
		color: var(--ink-soft);
		cursor: pointer;
	}

	.link-card button:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.icon {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.6;
		stroke-linecap: round;
	}

	.sep {
		width: 1px;
		height: 18px;
		background: var(--rule);
		margin: 0 4px;
	}

	.status {
		margin-left: auto;
		font-size: var(--text-xs);
		padding-right: 4px;
		min-width: 60px;
		text-align: right;
	}

	.page {
		min-height: 55vh;
		padding: clamp(16px, 3vw, 30px);
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: 0 0 14px 14px;
		box-shadow: var(--shadow);
		line-height: 1.7;
		overflow-wrap: anywhere;
	}

	.page:focus {
		outline: none;
		border-color: var(--rule-firm);
	}

	/* The editor writes plain tags, so they're styled here rather than inline. */
	.page :global(h2) {
		font-size: var(--text-xl);
		margin: 1.2em 0 0.4em;
	}
	.page :global(h3) {
		font-size: var(--text-lg);
		margin: 1.1em 0 0.35em;
	}
	.page :global(p) {
		margin: 0 0 0.7em;
	}
	.page :global(ul),
	.page :global(ol) {
		margin: 0 0 0.7em;
		padding-left: 1.5em;
	}
	.page :global(li) {
		margin-bottom: 0.25em;
	}
	.page :global(blockquote) {
		margin: 0.8em 0;
		padding-left: 14px;
		border-left: 3px solid var(--accent);
		color: var(--ink-soft);
	}
	.page-wrap {
		position: relative;
	}
	.page :global(img) {
		max-width: 100%;
		height: auto;
		border-radius: var(--radius-sm);
		margin: 0.5em 0;
		display: block;
		cursor: pointer;
	}
	.page :global(img.img-selected) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.resize-handle {
		position: absolute;
		width: 18px;
		height: 18px;
		background: var(--accent);
		border: 2px solid var(--paper);
		border-radius: 3px;
		cursor: nwse-resize;
		z-index: 3;
	}
	.page :global(hr) {
		border: none;
		border-top: 1px solid var(--rule-firm);
		margin: 1.2em 0;
	}
	.page :global(code) {
		font-family: var(--mono);
		font-size: 0.88em;
		background: var(--sunk);
		padding: 0.1em 0.3em;
		border-radius: 3px;
	}
	.hint {
		font-size: var(--text-xs);
		margin: 12px 2px 0;
	}

	.count {
		float: right;
	}

	/* One row to swipe along on a phone, rather than four rows of buttons over the page. */
	@media (max-width: 700px) {
		.toolbar {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
		}

		.toolbar > :global(*) {
			flex: none;
		}
	}

	/* A phone has no keyboard shortcuts to tell about. */
	.touch {
		display: none;
	}

	@media (pointer: coarse) {
		.keys {
			display: none;
		}

		.touch {
			display: inline;
		}
	}
</style>
