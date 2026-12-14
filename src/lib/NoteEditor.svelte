<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { confirmAction } from '$lib/confirm.svelte';
	import FindBar from '$lib/FindBar.svelte';
	import NoteIcon from '$lib/NoteIcon.svelte';

	type Props = {
		initialTitle: string;
		initialBody: string;
		onsave: (title: string, body: string) => Promise<void>;
		/** Must finish before the page changes, so it can't be the async onsave. False when it didn't save. */
		onleave: (title: string, body: string, unloading: boolean) => boolean;
	};

	let { initialTitle, initialBody, onsave, onleave }: Props = $props();
	let dirty = false;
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

	let undoStack: string[] = [];
	let redoStack: string[] = [];
	let lastSnapshot = untrack(() => initialBody);
	let undoTimer: ReturnType<typeof setTimeout>;

	function pushUndoState() {
		const html = editor?.innerHTML ?? '';
		if (html === lastSnapshot) return;
		undoStack.push(lastSnapshot);
		lastSnapshot = html;
		redoStack = [];
		if (undoStack.length > 100) undoStack.shift();
	}

	function scheduleUndoSnapshot() {
		clearTimeout(undoTimer);
		undoTimer = setTimeout(pushUndoState, 400);
	}

	function customUndo() {
		if (!editor) return;
		pushUndoState();
		if (undoStack.length === 0) return;
		redoStack.push(lastSnapshot);
		lastSnapshot = undoStack.pop()!;
		editor.innerHTML = lastSnapshot;
		queueSave();
	}

	function customRedo() {
		if (redoStack.length === 0 || !editor) return;
		undoStack.push(lastSnapshot);
		lastSnapshot = redoStack.pop()!;
		editor.innerHTML = lastSnapshot;
		queueSave();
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

	onDestroy(() => clearTimeout(timer));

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
		queueSave();
	}

	async function upload(file: File) {
		uploading = true;
		status = 'Adding image…';
		try {
			const form = new FormData();
			form.append('file', file);

			const response = await fetch('/api/media', { method: 'POST', body: form });
			if (!response.ok) {
				status = 'Image failed';
				return;
			}

			const { url } = await response.json();
			run('insertHTML', `<img src="${url}" alt="" />`);
		} finally {
			uploading = false;
		}
	}

	function onPaste(event: ClipboardEvent) {
		const image = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));

		if (image) {
			const file = image.getAsFile();
			if (file) {
				event.preventDefault();
				upload(file);
			}
			return;
		}

		const text = event.clipboardData?.getData('text/plain');
		if (text !== undefined) {
			event.preventDefault();
			pushUndoState();
			document.execCommand('insertText', false, text);
			// (The paste is its own step for Ctrl+Z at once, not 400 ms later: owner, 2026-11-18, a
			// long pasted chain that Ctrl+Z wouldn't take back.)
			clearTimeout(undoTimer);
			pushUndoState();
			queueSave();
		}
	}

	function onDrop(event: DragEvent) {
		const file = [...(event.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'));
		if (!file) return;

		event.preventDefault();
		upload(file);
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
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const line = caretLine();
		if (!line) return;

		if (event.key === 'Tab' && line.inList) {
			event.preventDefault();
			run(event.shiftKey ? 'outdent' : 'indent');
			return;
		}

		if (event.key === ' ' && !line.inList) {
			const typed = line.before.toString();
			const bullet = typed.match(BULLET);
			const number = typed.match(NUMBER);
			if (!bullet && !number) return;
			event.preventDefault();
			pushUndoState();
			// The marker goes; the line becomes a list item.
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(line.before);
			document.execCommand('delete');
			document.execCommand(number ? 'insertOrderedList' : 'insertUnorderedList');
			const start = number ? Number(number[2]) : 1;
			if (start > 1) getSelection()?.anchorNode?.parentElement?.closest('ol')?.setAttribute('start', String(start));
			queueSave();
			return;
		}

		if (event.key === 'Enter' && !event.shiftKey && !line.inList) {
			const typed = line.before.toString();
			const bullet = typed.match(TYPED_BULLET);
			const number = typed.match(TYPED_NUMBER);
			if (!bullet && !number) return;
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
			queueSave();
		}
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
			queueSave();
		}
		document.addEventListener('mousemove', onMove);
		document.addEventListener('mouseup', onEnd);
		document.addEventListener('touchmove', onMove);
		document.addEventListener('touchend', onEnd);
	}
</script>

<svelte:window onkeydown={onKey} />

<div class="wrap">
	<input
		class="title"
		bind:value={title}
		oninput={queueSave}
		onblur={save}
		placeholder="Untitled"
		aria-label="Page title"
	/>

	<div class="toolbar" role="toolbar" aria-label="Formatting">
		<button type="button" title="Bold" onclick={() => run('bold')}><b>B</b></button>
		<button type="button" title="Italic" onclick={() => run('italic')}><i>I</i></button>
		<button type="button" title="Underline" onclick={() => run('underline')}><u>U</u></button>
		<button type="button" title="Strikethrough" onclick={() => run('strikeThrough')}>
			<s>S</s>
		</button>

		<span class="sep" aria-hidden="true"></span>

		<button type="button" title="Large heading" onclick={() => run('formatBlock', 'h2')}>H1</button>
		<button type="button" title="Small heading" onclick={() => run('formatBlock', 'h3')}>H2</button>
		<button type="button" title="Normal text" onclick={() => run('formatBlock', 'p')}>Normal</button>

		<span class="sep" aria-hidden="true"></span>

		<button type="button" title="Bulleted list" aria-label="Bulleted list" onclick={() => run('insertUnorderedList')}><NoteIcon name="bullets" /></button>
		<button type="button" title="Numbered list" aria-label="Numbered list" onclick={() => run('insertOrderedList')}><NoteIcon name="numbers" /></button>
		<button type="button" title="Quote" aria-label="Quote" onclick={() => run('formatBlock', 'blockquote')}><NoteIcon name="quote" /></button>
		<button type="button" title="Divider" aria-label="Divider" onclick={() => run('insertHorizontalRule')}><NoteIcon name="divider" /></button>

		<span class="sep" aria-hidden="true"></span>

		<label class="image-btn" title="Add an image">
			{#if uploading}…{:else}<svg class="icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2.5 11.5 6 8l2.5 2.5L10.5 9l3 3" /></svg>{/if}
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
			<svg class="icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
				<circle cx="7" cy="7" r="4.5" />
				<path d="M10.4 10.4 14 14" />
			</svg>
		</button>

		<span class="status faint" aria-live="polite">{status}</span>
	</div>

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="page-wrap">
		<div
			class="page"
			bind:this={editor}
			contenteditable="true"
			role="textbox"
			tabindex="0"
			aria-multiline="true"
			aria-label="Page contents"
			oninput={() => { queueSave(); scheduleUndoSnapshot(); }}
			onblur={save}
			onpaste={onPaste}
			onkeydown={onEditorKey}
			ondrop={onDrop}
			ondragover={(e) => e.preventDefault()}
			onclick={onEditorClick}
		>
			{@html initialBody}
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
	</div>

	<p class="hint faint">
		<span class="keys">Paste or drop images straight in. Saves as you type; Ctrl+S saves now; Ctrl+F finds.</span>
		<span class="touch">Saves as you type.</span>
	</p>
</div>

<FindBar bind:this={finder} root={editor} onclose={afterFind} />

<style>
	.wrap {
		display: flex;
		flex-direction: column;
		gap: 0;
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

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 3px;
		padding: 6px clamp(8px, 2vw, 16px);
		background: var(--surface-2);
		border-inline: 1px solid var(--rule);
		position: sticky;
		top: 0;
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
		font-size: 0.86rem;
		cursor: pointer;
	}

	.toolbar button:hover,
	.image-btn:hover {
		background: var(--surface-2);
		border-color: var(--rule-firm);
		color: var(--ink);
	}

	.image-btn input {
		display: none;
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
		font-size: 0.75rem;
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
		font-size: 1.4rem;
		margin: 1.2em 0 0.4em;
	}
	.page :global(h3) {
		font-size: 1.15rem;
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
		border: 2px solid var(--bg);
		border-radius: 3px;
		cursor: nwse-resize;
		z-index: 3;
	}
	.page :global(hr) {
		border: none;
		border-top: 1px solid var(--rule-firm);
		margin: 1.2em 0;
	}
	.page :global(a) {
		color: var(--accent);
		text-decoration: underline;
	}
	.page :global(code) {
		font-family: var(--mono);
		font-size: 0.88em;
		background: var(--sunk);
		padding: 0.1em 0.3em;
		border-radius: 3px;
	}
	.page :global(table) {
		border-collapse: collapse;
		margin: 0.6em 0;
	}
	.page :global(td),
	.page :global(th) {
		border: 1px solid var(--rule);
		padding: 5px 9px;
	}

	.hint {
		font-size: 0.78rem;
		margin: 12px 2px 0;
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
