<!--
	A slider with a few named stops (Small … Largest): the name of the stop shows beside it.
-->
<script lang="ts">
	let {
		options,
		value,
		ariaLabel,
		onchange
	}: {
		options: readonly { value: string | number; label: string }[];
		value: string | number;
		ariaLabel: string;
		onchange: (next: string | number) => void;
	} = $props();

	const at = $derived(Math.max(0, options.findIndex((o) => o.value === value)));
</script>

<span class="word">{options[at]?.label}</span>
<input
	type="range"
	min="0"
	max={options.length - 1}
	step="1"
	value={at}
	aria-label={ariaLabel}
	aria-valuetext={options[at]?.label}
	oninput={(e) => {
		const next = options[Number(e.currentTarget.value)];
		if (next && next.value !== value) onchange(next.value);
	}}
/>

<style>
	.word {
		min-width: 5.5em;
		text-align: right;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	input {
		width: 150px;
		height: 24px;
		margin: 0;
		accent-color: var(--accent);
		cursor: pointer;
	}
</style>
