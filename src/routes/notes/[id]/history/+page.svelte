<script lang="ts">
	import { goto } from '$app/navigation';
	import NoteView from '$lib/NoteView.svelte';
	import BackLink from '$lib/BackLink.svelte';
	import type { PageData } from './$types';
	import { dateAndTime } from '$lib/dates';
	import { save } from '$lib/save.svelte';

	let { data }: { data: PageData } = $props();

	/** null = the page as it is now. */
	let selectedId = $state<number | null>(null);
	const selected = $derived(data.versions.find((v) => v.id === selectedId) ?? null);
	let restoring = $state(false);

	/** Word count from the HTML, for telling versions apart at a glance. */
	function words(html: string) {
		const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
		const n = text ? text.split(/\s+/).length : 0;
		return `${n} ${n === 1 ? 'word' : 'words'}`;
	}

	async function restore() {
		if (!selected) return;
		restoring = true;
		const restored = await save('/api/notes', { id: data.note.id, action: 'version', versionId: selected.id }, 'PATCH', "That version couldn't be restored. Try again.");
		restoring = false;
		if (restored) goto(`/notes/${data.note.id}`, { invalidateAll: true });
	}
</script>

<svelte:head><title>Version history · {data.note.title} · Catalog</title></svelte:head>

<BackLink href="/notes/{data.note.id}"><span data-no-translate data-page-name>{data.note.title}</span></BackLink>

<h1>Version history</h1>
<p class="muted lede">Saved as you edit, and just before most of a page is deleted.</p>


<div class="layout">
	<ol class="versions">
		<li>
			<button type="button" class:active={selectedId === null} onclick={() => (selectedId = null)}>
				<span class="v-when">Now</span>
				<span class="v-meta faint">{words(data.note.body)}</span>
			</button>
		</li>
		{#each data.versions as version (version.id)}
			<li>
				<button type="button" class:active={selectedId === version.id} onclick={() => (selectedId = version.id)}>
					<span class="v-when tabular">{dateAndTime(version.savedAt)}</span>
					<span class="v-meta faint">{version.title} · {words(version.body)}</span>
				</button>
			</li>
		{/each}
		{#if data.versions.length === 0}
			<li class="none faint">No earlier versions yet. They appear as you edit.</li>
		{/if}
	</ol>

	<section class="preview">
		<div class="preview-bar">
			<span class="faint">{selected ? `Version from ${dateAndTime(selected.savedAt)}` : 'The page as it is now'}</span>
			{#if selected}
				<button type="button" class="btn btn-primary" disabled={restoring} onclick={restore}>
					{restoring ? 'Restoring…' : 'Restore this version'}
				</button>
			{/if}
		</div>
		<NoteView title={selected?.title ?? data.note.title} body={selected?.body ?? data.note.body} />
	</section>
</div>

<style>
	h1 {
		font-size: clamp(1.6rem, 4.5vw, 2.1rem);
	}

	.lede {
		margin: 4px 0 18px;
		font-size: var(--text-sm);
		max-width: 70ch;
	}

	.layout {
		display: grid;
		grid-template-columns: 260px 1fr;
		gap: 20px;
		align-items: start;
	}

	.versions {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		max-height: 75vh;
		overflow-y: auto;
		position: sticky;
		top: 16px;
	}

	.versions li + li {
		border-top: 1px solid var(--rule);
	}

	.versions button {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 100%;
		padding: 10px 12px;
		border: none;
		background: var(--surface);
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		font: inherit;
	}

	.versions button:hover {
		background: var(--surface-2);
	}

	.versions button.active {
		background: var(--accent-bg);
		box-shadow: inset 3px 0 0 var(--accent);
	}

	.v-when {
		font-weight: 600;
		font-size: var(--text-sm);
	}

	.v-meta {
		font-size: var(--text-xs);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.none {
		padding: 12px;
		font-size: var(--text-sm);
	}

	.preview-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: 38px;
		margin-bottom: 10px;
		font-size: var(--text-sm);
	}

	@media (max-width: 720px) {
		.layout {
			grid-template-columns: 1fr;
		}

		.versions {
			position: static;
			max-height: 260px;
		}
	}
</style>
