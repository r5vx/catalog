<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import SettingRow from '$lib/SettingRow.svelte';
	import SettingToggle from '$lib/SettingToggle.svelte';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let resolved = $state<Awaited<PageData['report']> | null>(null);
	$effect(() => {
		let stale = false;
		Promise.resolve(data.report).then((val) => {
			if (!stale) resolved = val;
		});
		return () => { stale = true; };
	});
	const r = $derived(resolved ?? { library: 0, backups: 0, previews: 0, subtitles: 0, lookups: 0, appCache: 0, downloadsAhead: 0, youtube: 0, torrents: 0, limitMb: 500 });
	const measuring = $derived(resolved === null);
	/** What counts towards the limit: everything that can be had again. */
	const kept = $derived(r.previews + r.subtitles + r.lookups + r.appCache);

	let limitForm: HTMLFormElement | undefined = $state();
	let downloadsForm: HTMLFormElement | undefined = $state();
	let songsForm: HTMLFormElement | undefined = $state();
	/** Sent once the pick is in the form. */
	async function send(form: HTMLFormElement | undefined) {
		await tick();
		form?.requestSubmit();
	}

	/** Each kind's own share of the limit. */
	const shareOf = (kind: keyof typeof data.shares) => r.limitMb * 1024 * 1024 * data.shares[kind];

	function size(bytes: number): string {
		if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
		// A thousand megabytes is a gigabyte here, as in the sizes to pick from.
		const mb = bytes / 1024 / 1024;
		if (mb < 1000) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
		return `${Number((mb / 1000).toFixed(1))} GB`;
	}
</script>


<div class="sections">
	{#if form && 'error' in form && form.error}<p class="msg bad" role="alert">{form.error}</p>{/if}
	<section>
		<div class="head"><h2>Kept to load faster{#if measuring}&nbsp;<span class="faint" style="font-size: 0.78rem; font-weight: 400;">· measuring…</span>{/if}</h2></div>
		<p class="muted">
			Saved copies that make things open faster. Clearing them loses nothing.
		</p>

		<ul class="sizes">
			<li><span>Pictures and video</span><span class="faint">posters, and pieces of what you've watched</span><b class="tabular">{size(r.appCache)} <span class="of faint">of {size(shareOf('appCache'))}</span></b></li>
			<li><span>Preview pictures</span><span class="faint">shown on the progress bar</span><b class="tabular">{size(r.previews)} <span class="of faint">of {size(shareOf('previews'))}</span></b></li>
			<li><span>Subtitles</span><span class="faint">for shows you're watching</span><b class="tabular">{size(r.subtitles)} <span class="of faint">of {size(shareOf('subtitles'))}</span></b></li>
			<li><span>Looked up</span><span class="faint">details, scores, which file is which episode</span><b class="tabular">{size(r.lookups)} <span class="of faint">of {size(shareOf('lookups'))}</span></b></li>
			<li class="total"><span>Altogether</span><span></span><b class="tabular">{size(kept)} <span class="of faint">of {r.limitMb >= 1000 ? `${r.limitMb / 1000} GB` : `${r.limitMb} MB`}</span></b></li>
		</ul>

		<form method="POST" action="?/limit" use:enhance bind:this={limitForm} class="setting-list">
			<SettingRow title="Keep at most" hint="When it's full, the oldest is deleted first.">
				<SelectMenu align="right" name="mb" ariaLabel="Keep at most" value={String(r.limitMb)} options={data.limits.map((limit) => ({ value: String(limit.mb), label: limit.label }))} onchange={() => send(limitForm)} />
			</SettingRow>
		</form>

		<form method="POST" action="?/clear" use:enhance>
			<button type="submit" class="btn">Clear it all now</button>
			{#if form && 'cleared' in form}<span class="faint done">Cleared.</span>{/if}
		</form>
	</section>

	<section>
		<div class="head"><h2>Kept while you watch</h2></div>
		<ul class="sizes">
			<li><span>Movies and episodes</span><span class="faint">what's playing on every screen and the next episode, deleted 6 hours after</span><b class="tabular">{size(r.downloadsAhead)}</b></li>
			<li><span>YouTube</span><span class="faint">videos and replays, deleted 6 hours after</span><b class="tabular">{size(r.youtube)}</b></li>
			{#if r.torrents}<li><span>Torrents</span><span class="faint">deleted 2 days after</span><b class="tabular">{size(r.torrents)}</b></li>{/if}
			<li class="total"><span>Altogether</span><span></span><b class="tabular">{size(r.downloadsAhead + r.youtube + r.torrents)} <span class="of faint">of {data.downloadLimitGb} GB</span></b></li>
		</ul>
		<form method="POST" action="?/downloads" use:enhance bind:this={downloadsForm} class="setting-list">
			<SettingRow title="Keep at most" hint="About 0.5 to 2 GB an episode, up to 5 GB for a whole game. The oldest is deleted first.">
				<SelectMenu align="right" name="gb" ariaLabel="Keep at most" value={String(data.downloadLimitGb)} options={data.downloadLimits.map((gb) => ({ value: String(gb), label: `${gb} GB` }))} onchange={() => send(downloadsForm)} />
			</SettingRow>
		</form>
	</section>

	<section>
		<div class="head"><h2>Profile theme songs</h2></div>
		<ul class="sizes">
			<li><span>Songs kept</span><span class="faint">yours{data.songs.friends ? ' and your friends\'' : ''}, so they start at once</span><b class="tabular">{size(data.songs.bytes)} <span class="of faint">{data.songs.count} {data.songs.count === 1 ? 'song' : 'songs'}</span></b></li>
		</ul>
		<form method="POST" action="?/friendSongs" use:enhance bind:this={songsForm} class="setting-list">
			<input type="hidden" name="on" value={data.songs.friends ? '0' : '1'} />
			<SettingToggle title="Keep friends' songs on this computer" hint="Songs take about 4 MB each, up to 10 minutes long. When off, a friend's song plays from YouTube when you open their profile, a little slower to start. Your own is always kept." checked={data.songs.friends} onchange={() => songsForm?.requestSubmit()} />
		</form>
	</section>

	<section>
		<div class="head"><h2>Never cleared</h2></div>
		<ul class="sizes">
			<li><span>Your library</span><span class="faint">titles, ratings, notes, where you're up to</span><b class="tabular">{size(r.library)}</b></li>
			<li><span>Backups</span><span class="faint">copies of your library</span><b class="tabular">{size(r.backups)}</b></li>
		</ul>
	</section>
</div>

<style>
	.sections {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.head {
		border-bottom: 1px solid var(--rule);
		padding-bottom: 8px;
	}

	h2 {
		font-size: var(--text-lg);
	}

	.muted {
		font-size: var(--text-md);
		margin: 0;
	}

	.sizes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}

	.sizes li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: 16px;
		row-gap: 2px;
		align-items: baseline;
		padding: 10px 0;
		border-bottom: 1px solid var(--rule);
		font-size: var(--text-md);
	}

	.sizes li > span:first-child {
		grid-column: 1;
		grid-row: 1;
		font-weight: 500;
	}

	.sizes li > .faint {
		grid-column: 1;
		grid-row: 2;
		font-size: var(--text-sm);
	}

	.sizes li > b {
		grid-column: 2;
		grid-row: 1 / span 2;
		align-self: center;
		white-space: nowrap;
		text-align: right;
	}

	.of {
		font-weight: 400;
		font-size: var(--text-xs);
	}

	.sizes .total {
		border-bottom: none;
		font-weight: 600;
	}

	.sizes .total > b {
		grid-row: 1;
	}

	.done {
		margin-left: 10px;
		font-size: var(--text-sm);
	}

	@media (max-width: 520px) {
		.sizes li {
			grid-template-columns: 1fr auto;
		}

		.sizes .faint {
			display: none;
		}
	}
</style>
