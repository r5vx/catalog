<script lang="ts">
	const tongues = [
		[4, 37, 1.6, .7], [25, 58, 1.2, .16], [49, 43, 1.8, 1.1],
		[72, 68, 1.4, .6], [96, 49, 1.65, 1.4], [118, 57, 1.1, .85],
		[143, 66, 1.7, .32], [165, 48, 1.3, 1.15], [187, 59, 1.5, .9],
		[210, 41, 1.45, .22], [227, 32, 1.2, .8]
	];
</script>

<svg xmlns="http://www.w3.org/2000/svg" class="title-fire" viewBox="0 0 260 96" aria-hidden="true">
	<defs>
		<linearGradient id="title-flame" x2="0" y2="1">
			<stop stop-color="#a40025" stop-opacity=".4" />
			<stop offset=".42" stop-color="#ff303f" />
			<stop offset=".76" stop-color="#ff654b" />
			<stop offset="1" stop-color="#9e092b" stop-opacity=".05" />
		</linearGradient>
		<radialGradient id="title-heat">
			<stop stop-color="#ff233c" stop-opacity=".62" />
			<stop offset="1" stop-color="#b20027" stop-opacity="0" />
		</radialGradient>
	</defs>
	<ellipse cx="132" cy="75" rx="128" ry="21" fill="url(#title-heat)" />
	{#each tongues as [x, height, cycle, phase], i (i)}
		<g transform="translate({x + 5} {84 - height}) scale(1.12 {height / 60})">
			<g class="tongue" style:--cycle={`${cycle}s`} style:--phase={`-${phase}s`} style:--lean={i % 2 ? '-13deg' : '10deg'}>
				<path fill="url(#title-flame)" d="M3 60C-6 47 8 41 7 30c5 3 6 7 5 10C24 28 8 19 20 0c-2 14 6 17 8 26 2 7-2 12-2 16 5-2 8-7 9-13 12 21-2 29-9 31Z" />
				<path fill="#ffad73" opacity=".55" d="M11 58c-2-8 7-10 9-20 7 9-2 12 2 16 5-2 6-5 7-8 4 7 1 11-3 12Z" />
			</g>
		</g>
		<circle class="ember" cx={x + 17} cy={60 - i % 3 * 6} r={i % 4 === 0 ? 1.4 : .85}
			style:--cycle={`${cycle + .6}s`} style:--phase={`-${phase * 2}s`} style:--drift={`${(i % 5 - 2) * 9}px`} />
	{/each}
</svg>

<style>
	.title-fire {
		position: absolute;
		inset: auto -5% -8%;
		width: 110%;
		z-index: -1;
		pointer-events: none;
		overflow: visible;
		filter: drop-shadow(0 0 6px #f01a37a0);
	}
	.tongue {
		transform-box: fill-box;
		transform-origin: center bottom;
		animation: burn var(--cycle) ease-in-out var(--phase) infinite;
	}
	.ember { fill: #ffb382; animation: spark var(--cycle) ease-out var(--phase) infinite; }
	@keyframes burn {
		0%, 100% { opacity: .28; transform: scale(.8, .42) skewX(var(--lean)); }
		32% { opacity: .94; transform: scale(1, 1.03) skewX(0deg); }
		65% { opacity: .64; transform: scale(.83, .76) skewX(calc(var(--lean) * -.55)); }
		83% { opacity: .82; transform: scale(.71, .93) skewX(var(--lean)); }
	}
	@keyframes spark {
		0% { opacity: 0; }
		18% { opacity: .92; }
		100% { opacity: 0; transform: translate(var(--drift), -43px); }
	}
	@media (prefers-reduced-motion: reduce) {
		.tongue { animation: none; opacity: .65; }
		.ember { display: none; }
	}
</style>
