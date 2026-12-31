<script lang="ts">
	/**
	 * The moon's easter egg: `flag` is the answer, carried on the train's next pass, once, after
	 * which `onflagdone` is called; `mango` turns the moon into a mango (the streak used it);
	 * `cracks` (0-6) is how many times it's been tapped just now; `onmoon` is the moon being clicked.
	 */
	import { onMount, untrack } from 'svelte';
	let { flag = null, mango = false, cracks = 0, onmoon, onflagdone }: { flag?: string | null; mango?: boolean; cracks?: number; onmoon?: () => void; onflagdone?: () => void } = $props();

	/*
	 * The moon breaking (owner, 2026-12-06: "tapping the moon 7 times makes it break or shatter then
	 * the mango slowly rises from below the city skyline"): each tap cracks it a little more; when
	 * the mango comes it shakes, shatters into falling pieces, and the mango rises from behind the
	 * buildings to where the moon was. Only when it happens: a mango already there just shows.
	 */
	let mangoSeen = untrack(() => mango);
	let breaking = $state(false);
	$effect(() => {
		if (!mango) {
			mangoSeen = false;
			breaking = false;
			return;
		}
		if (mangoSeen) return;
		mangoSeen = true;
		breaking = true;
		const done = setTimeout(() => (breaking = false), 7500);
		return () => clearTimeout(done);
	});
	/** Six cracks from the middle out, pixel by pixel, in the order the taps make them. */
	const crackPaths = [
		[[173, 22], [172, 21], [172, 20], [171, 19], [170, 18], [170, 17], [169, 16]],
		[[175, 23], [176, 23], [177, 24], [178, 24], [179, 25], [180, 25], [181, 25]],
		[[174, 24], [174, 25], [173, 26], [173, 27], [174, 28], [174, 29], [174, 30]],
		[[175, 22], [176, 21], [176, 20], [177, 19], [178, 18], [178, 17], [179, 16]],
		[[172, 23], [171, 24], [170, 24], [169, 24], [168, 25], [167, 25], [165, 25]],
		[[175, 25], [176, 26], [177, 27], [178, 28], [178, 29], [179, 30], [180, 31]]
	].map((points) => points.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join(''));
	/** The moon in pieces: each pixel goes with the nearest of nine points, and each piece flies out from the middle. */
	const shards = (() => {
		const centres = [[174, 23], ...Array.from({ length: 8 }, (_, k) => {
			const angle = (k * 45 + 20 + (k % 3) * 9) * (Math.PI / 180);
			const reach = 7 + (k % 2) * 2;
			return [174 + Math.round(Math.cos(angle) * reach), 23 + Math.round(Math.sin(angle) * reach)];
		})];
		const pieces = centres.map(() => new Map<string, string>());
		for (let i = 0; i < 25; i++) {
			const radius = Math.round(Math.sqrt(12.5 ** 2 - (i - 12) ** 2));
			const y = 11 + i;
			const fill = i < 20 ? '#edf1ff' : '#c4d0ed';
			for (let x = 174 - radius; x <= 174 + radius; x++) {
				let nearest = 0;
				centres.forEach(([cx, cy], n) => {
					const [bx, by] = centres[nearest];
					if ((x - cx) ** 2 + (y - cy) ** 2 < (x - bx) ** 2 + (y - by) ** 2) nearest = n;
				});
				pieces[nearest].set(fill, `${pieces[nearest].get(fill) ?? ''}M${x} ${y}h1v1h-1z`);
			}
		}
		return centres.map(([cx, cy], n) => {
			const away = n === 0 ? [0, -1] : [cx - 174, cy - 23];
			const length = Math.hypot(away[0], away[1]) || 1;
			const distance = n === 0 ? 6 : 22 + (n % 3) * 7;
			return {
				dx: Math.round((away[0] / length) * distance),
				dy: Math.round((away[1] / length) * distance),
				rot: (n % 2 ? 1 : -1) * (40 + n * 17),
				paths: [...pieces[n]].map(([fill, d]) => ({ fill, d }))
			};
		});
	})();
	/** The flag as wide as its words (about 3.6 units a letter at this size). */
	const flagWidth = $derived(flag ? Math.min(150, Math.round(flag.length * 3.7) + 8) : 0);
	const shownFlag = $derived(flag && flag.length > 40 ? `${flag.slice(0, 39)}…` : flag);

	/*
	 * The train keeps its own time (below): the flag goes on while it waits off the left edge, so it
	 * never jumps, and comes off once that pass is over (owner, 2026-12-06: "it should just show the
	 * flag on the next trains passing … only show the answer once"). A pass is 18 s; the train
	 * waits off screen for its first 2.2.
	 */
	const TRAIN = 18;
	let passing = $state(false);
	$effect(() => {
		if (!flag) {
			passing = false;
			return;
		}
		const phase = (Date.now() / 1000) % TRAIN;
		const wait = phase < 1.8 ? 0 : (TRAIN - phase + 0.1) * 1000;
		let off: ReturnType<typeof setTimeout> | undefined;
		const on = setTimeout(() => {
			passing = true;
			off = setTimeout(() => {
				passing = false;
				onflagdone?.();
			}, (TRAIN - ((Date.now() / 1000) % TRAIN) + 0.1) * 1000);
		}, wait);
		return () => {
			clearTimeout(on);
			clearTimeout(off);
		};
	});

	/** The mango, pixel by pixel, one path per colour: tilted up to the right, yellow where the light falls. */
	const mangoPaths = (() => {
		const byColour = new Map<string, string>();
		for (let y = -12; y <= 12; y++) {
			for (let x = -15; x <= 15; x++) {
				const along = 0.8 * x - 0.6 * y;
				const across = 0.6 * x + 0.8 * y;
				if ((along / 14) ** 2 + (across / 9.5) ** 2 > 1) continue;
				const light = (x - y) / 26;
				const fill = light > 0.4 ? '#ffd84e' : light > 0 ? '#fbb03b' : light > -0.4 ? '#f58b3a' : '#e8603c';
				byColour.set(fill, `${byColour.get(fill) ?? ''}M${174 + x} ${23 + y}h1v1h-1z`);
			}
		}
		return [...byColour].map(([fill, d]) => ({ fill, d }));
	})();
	/*
	 * Everything moves by the clock, not from when the city was drawn: drawn again (a new round),
	 * it carries on where it was instead of starting over (owner, 2026-12-06: "everytime he gets
	 * something right, the pixel art animation resets").
	 */
	const now = Date.now() / 1000;
	const since = (cycle: number, phase = 0) => `-${((now + phase) % cycle).toFixed(2)}s`;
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

	/*
	 * The stars' shine and the windows' lights: one clock for all of them, eight times a second, and
	 * only the ones that changed are touched. Each used to have an animation of its own, and the 163
	 * of them kept a fifth of a processor core busy for as long as the page was open (2026-12-12).
	 */
	let city: SVGSVGElement;
	onMount(() => {
		const lights = [...city.querySelectorAll<SVGElement>('.twinkle, .room')].map((el) => ({
			el,
			star: el.classList.contains('twinkle'),
			cycle: Number(el.dataset.cycle),
			phase: Number(el.dataset.phase),
			rest: Number(el.dataset.rest ?? 0),
			shown: -1
		}));
		const root = document.documentElement;
		const less = window.matchMedia('(prefers-reduced-motion: reduce)');
		/** Soft at both ends, from 0 to 1. */
		const ease = (x: number) => x * x * (3 - 2 * x);
		const tick = () => {
			// (Still behind other windows, as the rest of the decoration: --decor-play in app.css.)
			if (document.hidden || root.classList.contains('window-away') || less.matches || root.dataset.motion === 'reduced') return;
			const time = Date.now() / 1000;
			for (const light of lights) {
				const at = ((time + light.phase) % light.cycle) / light.cycle;
				const bright = at < 0.17 ? ease(at / 0.17) : at < 0.46 ? ease((0.46 - at) / 0.29) : 0;
				const strength = light.star ? Math.round((light.rest + (1 - light.rest) * bright) * 14) / 14 : at >= 0.45 && at < 0.78 ? 0.18 : 0.95;
				if (strength === light.shown) continue;
				light.shown = strength;
				light.el.style.opacity = strength.toFixed(2);
			}
		};
		tick();
		const timer = setInterval(tick, 125);
		return () => clearInterval(timer);
	});
	const windows = towers.flatMap(([x, y, width], tower) =>
		Array.from({ length: Math.floor((86 - y) / 6) }, (_, row) =>
			Array.from({ length: Math.floor((width - 3) / 5) }, (_, col) => {
				const seed = (Math.imul(tower + 19, 42821) ^ Math.imul(row + 5, 73847) ^ Math.imul(col + 3, 12613)) >>> 0;
				return { x: x + 3 + col * 5, y: y + 4 + row * 6, seed };
			})
		).flat()
	);
</script>

<svg xmlns="http://www.w3.org/2000/svg" bind:this={city} viewBox="0 0 240 120" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges" aria-hidden="true">
	<defs>
		<pattern id="broadcast-dither" width="4" height="4" patternUnits="userSpaceOnUse">
			<path fill="#59436b" d="M0 0h1v1H0zm2 2h1v1H2z" />
		</pattern>
		<radialGradient id="broadcast-halo-mango">
			<stop stop-color="#ffc866" stop-opacity=".4" />
			<stop offset="1" stop-color="#ff9a4a" stop-opacity="0" />
		</radialGradient>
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
		<path class="twinkle" data-cycle={cycle} data-phase={phase} data-rest={rest} style:--rest={rest}
			d={large ? `M${x} ${y - 1}h1v3h-1z M${x - 1} ${y}h3v1h-3z` : `M${x} ${y}h1v1h-1z`}
			fill={large ? '#ecf0ff' : '#aebdec'} />
	{/each}
	{#if !mango || breaking}
		<circle class:halo-out={breaking} cx="174" cy="23" r="34" fill="url(#broadcast-halo)" />
	{/if}
	{#if mango}
		<circle class:halo-in={breaking} cx="174" cy="23" r="34" fill="url(#broadcast-halo-mango)" />
		<g class:rise={breaking}>
			{#each mangoPaths as { fill, d } (fill)}
				<path {fill} {d} />
			{/each}
			<path fill="#fff1a8" d="M179 16h3v1h-3zm-2 1h2v1h-2z" />
			<path fill="#7a4a2a" d="M184 13h1v2h-1zm1-1h1v1h-1z" />
			<path fill="#5fae4a" d="M187 9h4v1h-4zm-1 1h6v1h-6zm0 1h4v1h-4z" />
			<path fill="#3f8a3a" d="M188 10h3v1h-3z" />
		</g>
		{#if breaking}
			<g class="shatter">
				{#each shards as { dx, dy, rot, paths }, n (n)}
					<g class="shard" style:--dx={`${dx}px`} style:--dy={`${dy}px`} style:--rot={`${rot}deg`}>
						{#each paths as { fill, d } (fill)}
							<path {fill} {d} />
						{/each}
					</g>
				{/each}
				<path class="last-cracks" fill="#7d88b4" d={crackPaths.join('')} />
			</g>
			<circle class="burst" cx="174" cy="23" r="14" fill="none" stroke="#edf1ff" stroke-width="1" />
		{/if}
	{:else}
		{#each moon as radius, i (i)}
			<rect x={174 - radius} y={11 + i} width={radius * 2 + 1} height="1" fill={i < 20 ? '#edf1ff' : '#c4d0ed'} />
		{/each}
		<path fill="#b9c9e7" opacity=".68" d="M165 20h3v-2h5v2h-2v3h-6zm11 7h5v-2h3v4h-3v2h-5zm-7 4h4v1h-4z" />
		{#if cracks > 0}
			<path fill="#7d88b4" d={crackPaths.slice(0, Math.min(6, cracks)).join('')} />
		{/if}
	{/if}
	{#if onmoon}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<circle class="moon-spot" cx="174" cy="23" r="14" fill="transparent" onclick={onmoon} />
	{/if}
	<path fill="#4b4c77" d="M0 49h23v-2h22v2h15v2H28v2H0zm155-5h28v-3h28v2h29v3h-51v2h-34z" />
	<path fill="#312d52" d="M0 77h17v-8h6v-8h2v8h14v6h9v-12h20v7h12v-15h9v-4h6v4h11v14h21v-8h8v-5h11v5h11v11h17V60h13v7h21v-9h15v-5h2v5h15v62H0z" />
	{#each towers as [x, y, width], i (i)}
		<path fill={i % 2 ? '#242643' : '#2b294a'} d={`M${x} ${y}h${width}v${120 - y}H${x}z`} />
		<path fill="#3e4267" d={`M${x + 2} ${y - 2}h${width - 4}v2h-${width - 4}z M${x + width - 2} ${y}h1v${85 - y}h-1z`} />
	{/each}
	{#each windows as {x, y, seed} (`${x}:${y}:${seed}`)}
		<rect {x} {y} width="2" height={seed % 3 === 0 ? 3 : 2}
			fill={['#414368', '#615775', '#8e809b', '#d2a488', '#858fbc'][seed % 5]}
			class:room={seed % 11 < 3} data-cycle={9 + seed % 13} data-phase={seed % 159 / 10} />
	{/each}
	<path fill="#17172c" d="M0 120V56h21v-6h13v6h17v64zm192 0V63h11v-8h12v-5h2v5h10v8h13v57z" />
	<path fill="#373957" d="M2 57h47v2H2zm21-7h10v1H23zm171 13h46v2h-46z" />
	{#each Array(60) as _, i (i)}
		{@const seed = (i * 3497 ^ 0x6da9) >>> 0}
		<rect x={(i < 30 ? 5 : 197) + (i % 5) * 8} y={(i < 30 ? 62 : 68) + Math.floor(i % 30 / 5) * 7}
			width={seed % 2 ? 4 : 3} height="3" fill={['#403447', '#73637e', '#9d94bb', '#d3ac8b'][seed % 4]}
			class:room={seed % 7 < 3} data-cycle={7 + seed % 14} data-phase={seed % 97 / 10} />
	{/each}
	<g class="train" style:animation-delay={since(TRAIN)} style:--end={passing ? `${250 + flagWidth}px` : '244px'}>
		{#if passing}
			<!-- The answer, on a flag trailing behind the last carriage, for this one pass. -->
			<g class="flag" style:transform-origin="-2px 78px">
				<path fill="#c8c2d8" d="M-2 74h1v14h-1z" />
				<path fill="#ffe9c7" d={`M${-4 - flagWidth} 72h${flagWidth + 2}v10h-${flagWidth + 2}z`} />
				<path fill="#a06787" d={`M${-4 - flagWidth} 81h${flagWidth + 2}v1h-${flagWidth + 2}z`} />
				<text x={-3 - flagWidth / 2} y="79.4" text-anchor="middle" font-size="6.2" font-family="ui-monospace, Consolas, monospace" font-weight="700" fill="#2a1f3d">{shownFlag}</text>
			</g>
		{/if}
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
	/* (No pointer: the moon mustn't look like a button.) */
	.moon-spot { pointer-events: all; }
	.flag { animation: flag-wave 0.9s steps(4, end) infinite alternate; }
	@keyframes flag-wave {
		from { transform: skewY(-3deg); }
		to { transform: skewY(3deg); }
	}
	.twinkle { opacity: calc(var(--rest) + .2); }
	@keyframes eastbound {
		0%, 12% { transform: translateX(-124px); }
		/* Further with a flag, so its end is off screen too. */
		76%, 100% { transform: translateX(var(--end, 244px)); }
	}
	/* The moon breaking, then the mango rising (see `breaking`). */
	.shatter { animation: moon-shake 0.4s steps(8, end); }
	@keyframes moon-shake {
		0%, 100% { transform: translate(0, 0); }
		25% { transform: translate(1px, 0); }
		50% { transform: translate(-1px, 1px); }
		75% { transform: translate(1px, -1px); }
	}
	.last-cracks { animation: gone 0.4s steps(1, end) forwards; }
	@keyframes gone { to { opacity: 0; } }
	.shard {
		transform-box: fill-box;
		transform-origin: center;
		animation: shard-fly 1.6s cubic-bezier(.3, .6, .5, 1) 0.4s both;
	}
	@keyframes shard-fly {
		0% { transform: translate(0, 0) rotate(0); opacity: 1; }
		35% { transform: translate(calc(var(--dx) * .55), calc(var(--dy) * .55)) rotate(calc(var(--rot) * .4)); opacity: 1; }
		70% { transform: translate(calc(var(--dx) * .85), calc(var(--dy) * .7 + 18px)) rotate(calc(var(--rot) * .8)); opacity: .8; }
		100% { transform: translate(var(--dx), calc(var(--dy) * .6 + 70px)) rotate(var(--rot)); opacity: 0; }
	}
	.burst { opacity: 0; animation: burst 0.7s ease-out 0.4s both; transform-box: fill-box; transform-origin: center; }
	@keyframes burst {
		0% { opacity: .9; transform: scale(1); }
		100% { opacity: 0; transform: scale(2.2); }
	}
	.halo-out { animation: gone-slowly 1s ease-out 0.4s both; }
	@keyframes gone-slowly { to { opacity: 0; } }
	.halo-in { animation: come-slowly 3s ease-in 2.4s both; }
	@keyframes come-slowly { from { opacity: 0; } to { opacity: 1; } }
	/* From behind the buildings (drawn after it) up to where the moon was. */
	.rise { animation: mango-rise 5s cubic-bezier(.25, .55, .3, 1) 1.8s both; }
	@keyframes mango-rise {
		from { transform: translateY(66px); }
		to { transform: translateY(0); }
	}
	@media (prefers-reduced-motion: reduce) {
		.shatter, .burst, .halo-out { display: none; }
		.rise, .halo-in { animation: none; }
		.train { animation: none; transform: translateX(58px); }
		.flag { animation: none; }
	}
</style>
