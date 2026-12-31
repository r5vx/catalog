<span class="neon-sign">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 356 90" role="img" aria-label="Catasong">
	<defs>
		<path id="neon-c" d="M61 34c10-12 1-21-12-17-17 5-30 24-27 37 3 14 21 13 33 5l13-10" />
		<path id="neon-atas" d="M89 43c-4-7-16-2-22 7-7 12 1 17 9 13 6-3 10-9 15-20-5 12-8 19-2 20 10 2 24-25 31-39-4 8-19 38-12 40 6 2 16-6 20-13 6-11 16-15 21-8-5-8-17-1-22 10-5 11 5 14 13 7 5-4 9-11 11-17-5 12-9 21-2 21 9 0 19-14 24-24 1 7 8 12 5 18-3 7-13 8-16 3m-56-20 23-2" />
		<path id="neon-on" d="M178 59l11-10c8-10 21-15 24-6 3 9-8 21-17 21-8 1-10-6-6-14 4-8 12-13 18-13-3 8 3 12 14 8m-4 18c4-8 10-19 10-24 0 10-4 17-6 22 7-13 19-24 25-21 6 3-13 22-6 24 4 1 11-5 17-14" />
		<path id="neon-g" d="M282 43c-4-8-15-6-22 5-6 9-4 17 3 16 7-1 15-9 22-23-7 14-13 35-26 41-9 4-13-4-6-9 8-6 21-8 36-15 9-4 17-11 21-17" />
		<path id="neon-line" d="M41 76c30-6 68-5 104-4 29 1 61 2 91-4m66-41 6-7m-1 15 12-4" />
	</defs>

	<g class="tubes-off">
		<use href="#neon-c" /><use href="#neon-atas" /><use href="#neon-on" /><use href="#neon-g" /><use href="#neon-line" />
	</g>
	<g class="powered">
		<use href="#neon-c" /><use href="#neon-atas" /><use href="#neon-on" />
		<use href="#neon-g" class="loose-tube" />
		<use href="#neon-line" class="trim" />
	</g>
</svg>
<!-- The breathing glow: a wider one behind the sign, fading in and out. (Widening the sign's own glow
     redrew the page on every frame, 10% of a processor core while nothing played.) -->
<svg xmlns="http://www.w3.org/2000/svg" class="breath" viewBox="0 0 356 90" aria-hidden="true">
	<g><use href="#neon-c" /><use href="#neon-atas" /><use href="#neon-on" /><use href="#neon-g" /><use href="#neon-line" /></g>
</svg>
</span>

<style>
	.neon-sign {
		display: block;
		position: relative;
		isolation: isolate;
		width: min(100%, clamp(272px, 33vw, 356px));
		margin-bottom: 4px;
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	svg { display: block; width: 100%; overflow: visible; }
	.breath {
		position: absolute;
		inset: 0;
		z-index: -1;
		stroke: var(--neon);
		stroke-width: 3;
		opacity: 0;
		pointer-events: none;
		animation: neon-breathe 3.8s .82s ease-in-out infinite alternate;
	}
	.breath g { filter: drop-shadow(0 0 4px var(--neon)) drop-shadow(0 0 9px var(--neon)); }
	.tubes-off { stroke: color-mix(in srgb, var(--neon) 37%, #291c30); stroke-width: 4.8; }
	.powered {
		stroke: color-mix(in srgb, var(--neon) 18%, #fff);
		stroke-width: 3;
		filter: drop-shadow(0 0 1.2px var(--neon)) drop-shadow(0 0 3px var(--neon))
			drop-shadow(0 0 calc(5px + 8px * var(--pulse, 0)) var(--neon));
		animation: neon-start .82s steps(1, end) both;
	}
	.trim { stroke: color-mix(in srgb, var(--neon) 62%, #fff); stroke-width: 1.8; }
	.loose-tube { animation: loose-contact 8.2s 1.1s steps(1, end) infinite; }
	.powered, .loose-tube, .breath { animation-play-state: var(--decor-play, running); }
	@keyframes neon-start {
		0% { opacity: 0; }
		12%, 40%, 70%, 100% { opacity: 1; }
		25%, 56% { opacity: .2; }
	}
	@keyframes neon-breathe {
		to { opacity: .75; }
	}
	@keyframes loose-contact {
		0%, 53%, 54.2%, 100% { opacity: 1; }
		52%, 53.7% { opacity: .21; }
	}
	@media (prefers-reduced-motion: reduce) {
		.powered, .loose-tube, .breath { animation: none; }
		.powered { filter: drop-shadow(0 0 3px var(--neon)) drop-shadow(0 0 5px var(--neon)); }
	}
</style>
