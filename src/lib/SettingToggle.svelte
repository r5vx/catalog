<!--
	One setting with an on/off switch: its name, a short line under it, and the switch at the end.
	`sub` replaces the line with something richer (a status and a link). Put them in a `.setting-list`.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		hint = '',
		sub,
		checked,
		disabled = false,
		indent = false,
		onchange
	}: {
		title: string;
		hint?: string;
		sub?: Snippet;
		checked: boolean;
		disabled?: boolean;
		/** Belongs to the setting above it. */
		indent?: boolean;
		onchange: (on: boolean) => void;
	} = $props();

	const id = $props.id();
</script>

<label class="setting" class:indent>
	<span class="words">
		<span class="title" id="{id}-title">{title}</span>
		{#if sub}<span class="hint" id="{id}-hint">{@render sub()}</span>{:else if hint}<span class="hint" id="{id}-hint">{hint}</span>{/if}
	</span>
	<span class="switch">
		<input type="checkbox" role="switch" aria-labelledby="{id}-title" aria-describedby={sub || hint ? `${id}-hint` : undefined} {checked} {disabled} onchange={(e) => onchange(e.currentTarget.checked)} />
		<span class="track"></span>
	</span>
</label>

<style>
	.setting {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 0;
		border-top: 1px solid var(--rule);
		cursor: pointer;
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

	.switch {
		position: relative;
		flex: none;
		width: 40px;
		height: 22px;
	}

	.switch input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}

	.track {
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 999px;
		background: var(--rule-firm);
		box-shadow: inset 0 0 0 1px var(--ink-faint);
		transition: background 0.16s ease;
	}

	.track::after {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #fff;
		transition: transform 0.16s ease;
	}

	input:checked + .track {
		background: var(--accent);
		box-shadow: none;
	}

	input:checked + .track::after {
		transform: translateX(18px);
	}

	input:disabled + .track {
		opacity: 0.5;
	}

	input:focus-visible + .track {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
</style>
