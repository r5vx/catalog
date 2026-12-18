<!--
	One setting as a row: its name and a short line under it on the left, the control (a dropdown, a
	slider…) on the right. Put them in a `.setting-list`; SettingToggle is the same row with a switch.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, hint = '', children }: { title: string; hint?: string; children: Snippet } = $props();
</script>

<div class="setting">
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
		gap: 16px;
		padding: 10px 0;
		border-top: 1px solid var(--rule);
	}

	.setting:first-child {
		border-top: 0;
		padding-top: 4px;
	}

	.words {
		display: flex;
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
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.control :global(.dropdown-trigger) {
		min-width: 160px;
	}
</style>
