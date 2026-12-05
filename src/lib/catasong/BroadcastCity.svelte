<script lang="ts">
	const towers = [
		[0, 46, 27], [19, 61, 20], [33, 44, 21], [49, 53, 18], [62, 33, 18],
		[76, 56, 23], [96, 49, 15], [108, 62, 14], [119, 47, 20], [135, 35, 24],
		[157, 53, 17], [170, 39, 19], [185, 57, 20], [201, 30, 22], [220, 48, 20]
	];
	let starSeed = 0x6ed5;
	function starRandom() {
		starSeed = (Math.imul(starSeed, 1664525) + 1013904223) >>> 0;
		return starSeed / 2 ** 32;
	}
	const stars = Array.from({ length: 65 }, () => ({
		x: 2 + Math.floor(starRandom() * 236),
		y: 2 + Math.floor(starRandom() * 45),
		large: starRandom() < .19,
		cycle: 1.5 + starRandom() * 4.5,
		phase: starRandom() * 6,
		rest: .12 + starRandom() * .28
	}));
	const moon = Array.from({ length: 25 }, (_, i) => Math.round(Math.sqrt(12.5 ** 2 - (i - 12) ** 2)));
	const windows = towers.flatMap(([x, y, width], tower) =>
		Array.from({ length: Math.floor((86 - y) / 6) }, (_, row) =>
			Array.from({ length: Math.floor((width - 3) / 5) }, (_, col) => {
				const seed = (Math.imul(tower + 19, 42821) ^ Math.imul(row + 5, 73847) ^ Math.imul(col + 3, 12613)) >>> 0;
				return { x: x + 3 + col * 5, y: y + 4 + row * 6, seed };
			})
		).flat()
	);
</script>

<svg viewBox="0 0 240 120" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges" aria-hidden="true">
	<defs>
		<pattern id="broadcast-dither" width="4" height="4" patternUnits="userSpaceOnUse">
			<path fill="#59436b" d="M0 0h1v1H0zm2 2h1v1H2z" />
		</pattern>
		<radialGradient id="broadcast-halo">
			<stop stop-color="#aac7f2" stop-opacity=".38" />
			<stop offset="1" stop-color="#8d94de" stop-opacity="0" />
		</radialGradient>
		<linearGradient id="broadcast-sky" x2="0" y2="1">
			<stop stop-color="#0d1028" />
			<stop offset=".18" stop-color="#181c3c" />
			<stop offset=".35" stop-color="#303255" />
			<stop offset=".54" stop-color="#514063" />
			<stop offset=".72" stop-color="#644760" />
		</linearGradient>
	</defs>
	<path fill="url(#broadcast-sky)" d="M0 0h240v120H0z" />
	<path fill="url(#broadcast-dither)" opacity=".4" d="M0 38h240v36H0z" />
	{#each stars as { x, y, large, cycle, phase, rest }, i (i)}
		<path class="twinkle" style:--cycle={`${cycle}s`} style:--phase={`-${phase}s`} style:--rest={rest}
			d={large ? `M${x} ${y - 1}h1v3h-1z M${x - 1} ${y}h3v1h-3z` : `M${x} ${y}h1v1h-1z`}
			fill={large ? '#ecf0ff' : '#aebdec'} />
	{/each}
	<circle cx="174" cy="23" r="34" fill="url(#broadcast-halo)" />
	{#each moon as radius, i (i)}
		<rect x={174 - radius} y={11 + i} width={radius * 2 + 1} height="1" fill={i < 20 ? '#edf1ff' : '#c4d0ed'} />
	{/each}
	<path fill="#b9c9e7" opacity=".68" d="M165 20h3v-2h5v2h-2v3h-6zm11 7h5v-2h3v4h-3v2h-5zm-7 4h4v1h-4z" />
	<path fill="#4b4c77" d="M0 49h23v-2h22v2h15v2H28v2H0zm155-5h28v-3h28v2h29v3h-51v2h-34z" />
	<path fill="#312d52" d="M0 77h17v-8h6v-8h2v8h14v6h9v-12h20v7h12v-15h9v-4h6v4h11v14h21v-8h8v-5h11v5h11v11h17V60h13v7h21v-9h15v-5h2v5h15v62H0z" />
	{#each towers as [x, y, width], i (i)}
		<path fill={i % 2 ? '#242643' : '#2b294a'} d={`M${x} ${y}h${width}v${120 - y}H${x}z`} />
		<path fill="#3e4267" d={`M${x + 2} ${y - 2}h${width - 4}v2h-${width - 4}z M${x + width - 2} ${y}h1v${85 - y}h-1z`} />
	{/each}
	{#each windows as {x, y, seed} (`${x}:${y}:${seed}`)}
		<rect {x} {y} width="2" height={seed % 3 === 0 ? 3 : 2}
			fill={['#414368', '#615775', '#8e809b', '#d2a488', '#858fbc'][seed % 5]}
			class:room={seed % 11 < 3} style:--cycle={`${9 + seed % 13}s`} style:--phase={`-${seed % 159 / 10}s`} />
	{/each}
	<path fill="#17172c" d="M0 120V56h21v-6h13v6h17v64zm192 0V63h11v-8h12v-5h2v5h10v8h13v57z" />
	<path fill="#373957" d="M2 57h47v2H2zm21-7h10v1H23zm171 13h46v2h-46z" />
	{#each Array(60) as _, i (i)}
		{@const seed = (i * 3497 ^ 0x6da9) >>> 0}
		<rect x={(i < 30 ? 5 : 197) + (i % 5) * 8} y={(i < 30 ? 62 : 68) + Math.floor(i % 30 / 5) * 7}
			width={seed % 2 ? 4 : 3} height="3" fill={['#403447', '#73637e', '#9d94bb', '#d3ac8b'][seed % 4]}
			class:room={seed % 7 < 3} style:--cycle={`${7 + seed % 14}s`} style:--phase={`-${seed % 97 / 10}s`} />
	{/each}
	<g class="train">
		<path fill="#22203b" d="M0 85h111v2h6v3h4v6H0z" />
		<path fill="#a06787" d="M2 88h111v2H2zm0 6h117v1H2z" />
		<path fill="#ffd3a4" d="M6 89h9v3H6zm13 0h9v3h-9zm13 0h9v3h-9zm20 0h9v3h-9zm13 0h9v3h-9zm13 0h9v3h-9zm20 0h10v3H98zm19 3h4v1h-4z" />
	</g>
	<path fill="#171629" d="M0 96h240v5H0zm27 4h4v20h-4zm63 0h4v20h-4zm61 0h4v20h-4zm63 0h4v20h-4z" />
	<path fill="#121322" d="M0 120v-18h17v6h27v-4h17v9h28v-5h18v4h23v-7h18v10h19v-6h23v-6h40v-5h10v22z" />
</svg>

<style>
	svg { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: inherit; image-rendering: pixelated; }
	.train { animation: eastbound 18s steps(380, end) infinite; }
	.twinkle { opacity: calc(var(--rest) + .2); animation: star-shine var(--cycle) ease-in-out var(--phase) infinite; }
	.room { animation: room-light var(--cycle) steps(1) var(--phase) infinite; }
	@keyframes star-shine { 0%, 46%, 100% { opacity: var(--rest); } 17% { opacity: 1; } }
	@keyframes room-light { 0%, 78%, 100% { opacity: .95; } 45% { opacity: .18; } }
	@keyframes eastbound {
		0%, 12% { transform: translateX(-124px); }
		76%, 100% { transform: translateX(244px); }
	}
	@media (prefers-reduced-motion: reduce) {
		.train { animation: none; transform: translateX(58px); }
		.twinkle, .room { animation: none; }
	}
</style>
