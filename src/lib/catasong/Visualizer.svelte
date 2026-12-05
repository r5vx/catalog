<script lang="ts">
	/*
	 * Bars drawn from the sound itself while it plays (the player's analyser); low and still
	 * when nothing does. Colors come from the page's --cs-hot and --cs-deep.
	 */
	import type { SongPlayer } from './player.svelte';

	let { player, bars = 40, centered = false, onlevel }: {
		player: SongPlayer; bars?: number; centered?: boolean; onlevel?: (level: number) => void;
	} = $props();

	let canvas = $state<HTMLCanvasElement | null>(null);

	$effect(() => {
		const playing = player.playing;
		const el = canvas;
		if (!el) return;
		const draw = el.getContext('2d')!;
		const heights = new Array(bars).fill(0);
		const analyser = player.analyser;
		const data = new Uint8Array(analyser?.frequencyBinCount ?? 0);
		const spectrum = new Float32Array(data.length);
		const peaks = new Float32Array(bars).fill(-68);
		const floors = new Float32Array(bars).fill(-88);
		const binHz = (analyser?.context.sampleRate ?? 48000) / (analyser?.fftSize ?? 2048);
		const bands = Array.from({ length: bars }, (_, i) => {
			const bin = (index: number) => Math.max(1, Math.round(95 * (12500 / 95) ** (index / bars) / binHz));
			return [bin(i), Math.max(bin(i) + 1, bin(i + 1))];
		});
		let frame = 0;
		let level = 0;
		let bassAverage = 0;

		const paint = () => {
			const width = el.clientWidth;
			const height = el.clientHeight;
			if (!width || !height) {
				if (playing) frame = requestAnimationFrame(paint);
				return;
			}
			const scale = window.devicePixelRatio || 1;
			if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) {
				el.width = Math.round(width * scale);
				el.height = Math.round(height * scale);
			}
			draw.setTransform(scale, 0, 0, scale, 0, 0);
			draw.clearRect(0, 0, width, height);

			const style = getComputedStyle(el);
			const hot = style.getPropertyValue('--cs-hot').trim() || '#e994c2';
			const deep = style.getPropertyValue('--cs-deep').trim() || '#8a6bff';
			const gradient = draw.createLinearGradient(0, height, 0, 0);
			gradient.addColorStop(0, deep);
			gradient.addColorStop(1, hot);
			draw.fillStyle = gradient;

			if (playing) {
				if (centered) analyser?.getByteFrequencyData(data);
				else analyser?.getFloatFrequencyData(spectrum);
			}
			if (onlevel) {
				let target = player.level();
				if (playing && centered) {
					const last = Math.min(data.length - 1, Math.max(1, Math.floor(140 / binHz)));
					let bass = 0;
					for (let bin = 1; bin <= last; bin++) bass += data[bin] / 255;
					bass /= Math.max(1, last);
					bassAverage += (bass - bassAverage) * .055;
					target = Math.min(1, target * 1.55 + Math.max(0, bass - bassAverage) * 1.35);
				}
				level += (target - level) * (centered ? (target > level ? .58 : .15) : .35);
				onlevel(level);
			}
			const gap = Math.min(centered ? 5 : 3, width / (bars * 2));
			const barWidth = (width - gap * (bars - 1)) / bars;
			for (let i = 0; i < bars; i++) {
				let target = 0;
				if (playing && centered) {
					const bin = Math.floor((i / bars) ** 1.4 * data.length * .083);
					target = (data[bin] ?? 0) / 255;
				} else if (playing) {
					const [start, end] = bands[i];
					let db = -110;
					for (let bin = start; bin < end; bin++) db = Math.max(db, spectrum[bin] ?? -110);
					peaks[i] = Math.max(db, peaks[i] - .18);
					floors[i] = Math.min(db, floors[i] + (db - floors[i]) * .018);
					const contrast = Math.max(0, (db - floors[i] - 3) / Math.max(18, peaks[i] - floors[i]));
					target = contrast ** 1.4 * Math.min(1, Math.max(0, (db + 91) / 23));
				}
				heights[i] += (target - heights[i]) * (target > heights[i] ? 0.78 : 0.27);
				const silhouette = .11 + (.56 * Math.sin(i * 1.64) ** 2 + .44 * Math.cos(i * .39) ** 2) * (.26 + .48 * Math.sin(i * .22) ** 2);
				const h = Math.max(2, (centered ? Math.max(silhouette * .85, heights[i]) : heights[i]) * height);
				const x = i * (barWidth + gap);
				draw.beginPath();
				draw.globalAlpha = !centered && !playing ? .36 : 1;
				draw.roundRect(x, centered ? (height - h) / 2 : height - h, barWidth, h, Math.min(3, barWidth / 2));
				draw.fill();
			}
			if (playing) frame = requestAnimationFrame(paint);
		};
		const observer = new ResizeObserver(() => { if (!playing) paint(); });
		observer.observe(el);
		frame = requestAnimationFrame(paint);
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	});
</script>

<canvas bind:this={canvas} class="visualizer" class:centered aria-hidden="true"></canvas>

<style>
	.visualizer {
		display: block;
		width: 100%;
		height: var(--visualizer-height, 64px);
	}
	.centered { height: clamp(68px, 14vw, 165px); }
</style>
