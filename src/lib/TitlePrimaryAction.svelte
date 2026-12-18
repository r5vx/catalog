<script lang="ts">
	let { href, label, onpointerenter, onpointerleave, onfocus, onblur }: {
		href: string; label: string; onpointerenter?: () => void; onpointerleave?: () => void; onfocus?: () => void; onblur?: () => void;
	} = $props();
</script>

<a {href} class="btn-hero-watch" {onpointerenter} {onpointerleave} {onfocus} {onblur}>
	<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
	<span>{label}</span>
</a>

<style>
	.btn-hero-watch {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 42px;
		box-sizing: border-box;
		padding: 0 24px;
		border-radius: var(--radius-sm);
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-md);
		font-weight: 700;
		text-decoration: none;
		box-shadow: 0 6px 20px color-mix(in srgb, var(--accent) 32%, transparent);
		transition: transform 0.15s ease, filter 0.15s ease;
	}
	.btn-hero-watch:hover {
		filter: brightness(1.08);
		transform: translateY(-1px);
	}
</style>
