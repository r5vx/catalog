<!--
	One setting as a row: its name and a short line under it on the left, the control (a dropdown, a
	slider…) on the right. Put them in a `.setting-list`; SettingToggle is the same row with a switch.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		hint = '',
		indent = false,
		children
	}: { title: string; hint?: string; /** Belongs to the setting above it. */ indent?: boolean; children: Snippet } = $props();
</script>

<div class="setting" class:indent>
	<span class="words">
		<span class="title">{title}</span>
		{#if hint}<span class="hint">{hint}</span>{/if}
	</span>
	<div class="control">{@render children()}</div>
</div>

<style>
	.setting {
		display: flex;
		align-items: center;
		justify-content: space-between;
		/* (On a phone, or with long words, the control goes under them.) */
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 10px 0;
		border-top: 1px solid var(--rule);
	}

	.setting:first-child {
		border-top: 0;
		padding-top: 4px;
	}

	.setting:last-child {
		padding-bottom: 2px;
	}

	.setting.indent {
		padding-inline-start: 16px;
	}

	.words {
		display: flex;
		flex: 1 1 170px;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.title {
		font-size: var(--text-md);
		color: var(--ink);
	}

	.hint {
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}

	.control {
		display: flex;
		flex: 0 1 auto;
		max-width: 100%;
		align-items: center;
		gap: 10px;
	}

	.control :global(.dropdown-trigger) {
		min-width: 160px;
	}
</style>
