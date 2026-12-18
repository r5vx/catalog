<!-- An on/off switch with its words beside it: the same look as "Show watched" (MoreLikeThis.svelte). -->
<script lang="ts">
	let {
		on,
		text,
		hint = '',
		onchange
	}: {
		on: boolean;
		text: string;
		/** A smaller line under it. */
		hint?: string;
		onchange: (on: boolean) => void;
	} = $props();
</script>

<button type="button" class="on-off" role="switch" aria-checked={on} onclick={() => onchange(!on)}>
	<span class="on-off-track" class:on><span class="on-off-knob"></span></span>
	<span class="on-off-words">{text}{#if hint}<small>{hint}</small>{/if}</span>
</button>

<style>
	.on-off {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-size: var(--text-md);
		text-align: start;
		cursor: pointer;
	}

	.on-off-track {
		position: relative;
		flex: none;
		width: 34px;
		height: 20px;
		border-radius: 999px;
		/* (Seen on any surface, the dark picture behind a list's heading too.) */
		background: color-mix(in srgb, currentColor 28%, transparent);
		transition: background 0.15s ease;
	}
	.on-off-track.on {
		background: var(--accent);
	}

	.on-off-knob {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 3px rgb(0 0 0 / 30%);
		transition: transform 0.15s ease;
	}
	.on .on-off-knob {
		transform: translateX(14px);
	}

	.on-off-words small {
		display: block;
		font-size: var(--text-xs);
		opacity: 0.72;
	}

	.on-off:focus-visible {
		outline: none;
	}
	.on-off:focus-visible .on-off-track {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
</style>
