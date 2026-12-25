/**
 * The moving backgrounds of the Catalog themes (owner, 2026-12-11: "add custom backgrounds for all
 * the catalog themes … like sakura tree or leaves … or like a lake … be creative with it"; the
 * old ones were "barely noticeable").
 *
 * Each scene is drawn on two canvases behind the pages (src/lib/ThemeScene.svelte): `still` once
 * per window size (sky, hills, the moon, the sheet's frame), `frame` many times a second on a
 * cleared canvas (petals, embers, the moving grid). Kept soft and mostly at the edges and the
 * bottom, so text over the page stays easy to read. Nothing is a picture file: it's all drawn here.
 *
 * Settings shows a still of each in its theme card (`paintPreview`).
 */

export type SceneRun = {
	/** The parts that don't move, drawn once for this size. */
	still(ctx: CanvasRenderingContext2D): void;
	/** One frame of the moving parts on a cleared canvas. `t`: seconds since start; `dt`: since the last frame. */
	frame(ctx: CanvasRenderingContext2D, t: number, dt: number): void;
	/** How strong the still canvas is at time t (light that breathes), when it changes. */
	stillOpacity?(t: number): number;
};
type SceneMaker = (w: number, h: number) => SceneRun;

const TAU = Math.PI * 2;

/** Where the mouse was last seen, and when (0: not yet). Kept up to date while a scene runs. */
const pointer = { x: 0, y: 0, at: 0 };

/** The same "random" numbers every time, so the hills don't move between pages. */
function rng(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A rolling line of hills: a few sine waves of different lengths added together. */
function ridge(seed: number, amp: number, width: number) {
	const r = rng(seed);
	const waves = [0, 1, 2, 3, 4].map((i) => ({ f: (TAU / width) * (1 + i * 1.9 + r()), a: amp / (1 + i * 1.6), p: r() * TAU }));
	return (x: number) => waves.reduce((sum, wv) => sum + wv.a * (0.5 + 0.5 * Math.sin(x * wv.f + wv.p)), 0);
}

function canvas(w: number, h: number) {
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(w));
	c.height = Math.max(1, Math.round(h));
	return c;
}

/** A soft round glow, drawn once and stamped many times (much cheaper than a blur each frame). */
function glowSprite(size: number, stops: [number, string][]) {
	const c = canvas(size, size);
	const g = c.getContext('2d')!;
	const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	for (const [at, color] of stops) grad.addColorStop(at, color);
	g.fillStyle = grad;
	g.fillRect(0, 0, size, size);
	return c;
}

/** A wisp of smoke or mist: overlapping soft blobs. */
function smokeSprite(seed: number, size: number, rgb: string) {
	const r = rng(seed);
	const c = canvas(size, size);
	const g = c.getContext('2d')!;
	for (let i = 0; i < 14; i++) {
		const x = size * (0.25 + r() * 0.5);
		const y = size * (0.3 + r() * 0.4);
		const rad = size * (0.12 + r() * 0.2);
		const grad = g.createRadialGradient(x, y, 0, x, y, rad);
		grad.addColorStop(0, `rgb(${rgb} / ${0.22 + r() * 0.2})`);
		grad.addColorStop(1, `rgb(${rgb} / 0)`);
		g.fillStyle = grad;
		g.fillRect(0, 0, size, size);
	}
	return c;
}

/* ==========================================================================
   Sakura: a night with a huge pale moon and a cherry branch in front of it,
   another in the bottom left corner. The branches sway a little; petals come
   loose from them and float down, a few close by and out of focus.

   `still` holds the sky, the stars and the moon. The branches are drawn once
   into a picture that `frame` puts on top, turned a hair back and forth.
   ========================================================================== */
const sakura: SceneMaker = (w, h) => {
	type P = [number, number];
	/** How big things are drawn: 1 on a 1600 × 900 window. */
	const u = clamp(Math.sqrt(w * h) / 1200, 0.5, 1.8);
	const res = Math.min(window.devicePixelRatio || 1, 1.5);

	/** One petal, its base at 0,0 and the notched tip at 0,−1. */
	const PETAL = new Path2D('M0 0C-.16 -.12 -.47 -.42 -.43 -.72C-.4 -.93 -.2 -1.02 -.09 -.98L0 -.86L.09 -.98C.2 -1.02 .4 -.93 .43 -.72C.47 -.42 .16 -.12 0 0Z');
	/** A loose one: slimmer, with only a nick at the tip, so it never looks like a heart. */
	const LOOSE = new Path2D('M0 0C-.2 -.1 -.42 -.38 -.36 -.68C-.31 -.88 -.15 -1 -.05 -.97L0 -.92L.05 -.97C.15 -1 .31 -.88 .36 -.68C.42 -.38 .2 -.1 0 0Z');
	type Tones = { tip: string; mid: string; deep: string; edge: string; stamen: string; dot: string };
	const LIT: Tones = { tip: '#ffe3ec', mid: '#ffb3cb', deep: '#e0507f', edge: 'rgb(190 60 110 / 35%)', stamen: '#c23a6b', dot: '#ffe9a8' };
	/** Blossoms behind the branch, in its shade. */
	const SHADED: Tones = { tip: '#c9739a', mid: '#a94f7e', deep: '#7d2f5a', edge: 'rgb(90 20 60 / 40%)', stamen: '#7d2f5a', dot: '#c98a8f' };
	const WOOD = '#1a0d1c', WOOD_LIT = '#6d3a5e', STEM = '#7c3350', BUD = '#f0709a';

	/** A smooth line through points. */
	function smooth(points: P[], steps: number): P[] {
		const out: P[] = [];
		for (let i = 0; i < points.length - 1; i++) {
			const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
			for (let k = 0; k < steps; k++) {
				const t = k / steps, t2 = t * t, t3 = t2 * t;
				const at = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
				out.push([at(p0[0], p1[0], p2[0], p3[0]), at(p0[1], p1[1], p2[1], p3[1])]);
			}
		}
		out.push(points[points.length - 1]);
		return out;
	}

	/** An open blossom as a picture, `s` its radius, seen a little from the side. */
	function blossom(s: number, tones: Tones, r: () => number) {
		const c = canvas(s * 2.5 * res, s * 2.5 * res);
		const g = c.getContext('2d')!;
		g.scale(res, res);
		g.translate(s * 1.25, s * 1.25);
		g.rotate(r() * TAU);
		g.scale(1, 0.62 + r() * 0.38);
		g.rotate(r() * TAU);
		for (const i of [0, 2, 4, 1, 3]) {
			g.save();
			g.rotate((i / 5) * TAU + (r() - 0.5) * 0.12);
			const k = s * (0.94 + r() * 0.1);
			g.scale(k, k);
			const fill = g.createLinearGradient(0, 0, 0, -1);
			fill.addColorStop(0, tones.deep);
			fill.addColorStop(0.32, tones.mid);
			fill.addColorStop(1, tones.tip);
			g.fillStyle = fill;
			g.fill(PETAL);
			g.strokeStyle = tones.edge;
			g.lineWidth = 0.022;
			g.stroke(PETAL);
			g.restore();
		}
		g.strokeStyle = tones.stamen;
		g.lineWidth = Math.max(0.7, s * 0.028);
		g.lineCap = 'round';
		for (let i = 0; i < 13; i++) {
			const a = (i / 13) * TAU + r() * 0.3;
			const d = s * (0.24 + r() * 0.2);
			g.beginPath();
			g.moveTo(0, 0);
			g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
			g.stroke();
			g.fillStyle = tones.dot;
			g.beginPath();
			g.arc(Math.cos(a) * d, Math.sin(a) * d, Math.max(0.9, s * 0.045), 0, TAU);
			g.fill();
		}
		return c;
	}

	type Limb = { line: P[]; from: number; to: number };
	/** Where blossoms sit: a place, which way the twig points there, and how many. */
	type Tip = { x: number; y: number; a: number; n: number };

	/** A branch along hand-placed points, with twigs that fork off it. */
	function grow(main: P[], width: number, r: () => number): { limbs: Limb[]; tips: Tip[] } {
		const limbs: Limb[] = [];
		const tips: Tip[] = [];
		const twig = (x: number, y: number, angle: number, long: number, wide: number, forks: boolean) => {
			const points: P[] = [[x, y]];
			const steps = forks ? 4 : 3;
			let a = angle, px = x, py = y;
			for (let i = 0; i < steps; i++) {
				a += (r() - 0.5) * 0.75;
				px += Math.cos(a) * (long / steps);
				py += Math.sin(a) * (long / steps);
				points.push([px, py]);
			}
			const line = smooth(points, 8);
			limbs.push({ line, from: wide, to: Math.max(1.1 * u, wide * 0.3) });
			tips.push({ x: px, y: py, a, n: forks ? 3 : 2 + Math.floor(r() * 3) });
			if (forks) {
				let side = r() < 0.5 ? 1 : -1;
				for (let i = 9; i < line.length - 4; i += 11 + Math.floor(r() * 5)) {
					twig(line[i][0], line[i][1], a + side * (0.55 + r() * 0.5), long * (0.5 + r() * 0.35), wide * 0.55, false);
					side = -side;
				}
			} else if (r() < 0.22) {
				const m = line[Math.floor(line.length * 0.55)];
				tips.push({ x: m[0], y: m[1], a, n: 2 });
			}
		};
		const trunk = smooth(main, 16);
		limbs.push({ line: trunk, from: width, to: width * 0.16 });
		let side = 1;
		for (let i = 14; i < trunk.length - 6; i += 8 + Math.floor(r() * 6)) {
			const t = i / trunk.length;
			const [x, y] = trunk[i], [x2, y2] = trunk[i + 3];
			const along = Math.atan2(y2 - y, x2 - x);
			twig(x, y, along + side * (0.5 + r() * 0.4), (235 - 100 * t) * u * (0.7 + r() * 0.6), width * (0.34 - t * 0.16), true);
			side = -side;
			if (r() < 0.5) tips.push({ x, y, a: along - side, n: 2 });
		}
		const end = trunk[trunk.length - 1], before = trunk[trunk.length - 4];
		tips.push({ x: end[0], y: end[1], a: Math.atan2(end[1] - before[1], end[0] - before[0]), n: 4 });
		return { limbs, tips };
	}

	/** Wood: thick to thin, a little knotty, moonlight along its upper edge. */
	function wood(g: CanvasRenderingContext2D, { line, from, to }: Limb) {
		const a: P[] = [], b: P[] = [];
		line.forEach((p, i) => {
			const o = line[Math.max(0, i - 1)], q = line[Math.min(line.length - 1, i + 1)];
			const len = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1;
			const nx = -(q[1] - o[1]) / len, ny = (q[0] - o[0]) / len;
			const thick = from + (to - from) * Math.pow(i / (line.length - 1), 0.8);
			const half = (thick / 2) * (1 + 0.16 * Math.sin(i * 1.3) * Math.sin(i * 0.37 + from));
			a.push([p[0] + nx * half, p[1] + ny * half]);
			b.push([p[0] - nx * half, p[1] - ny * half]);
		});
		const shape = new Path2D();
		[...a, ...[...b].reverse()].forEach((p, i) => (i ? shape.lineTo(...p) : shape.moveTo(...p)));
		shape.closePath();
		g.fillStyle = WOOD;
		g.fill(shape);
		g.lineJoin = 'round';
		g.strokeStyle = WOOD;
		g.lineWidth = 1;
		g.stroke(shape);
		if (from <= 4 * u) return;
		g.save();
		g.clip(shape);
		g.strokeStyle = WOOD_LIT;
		g.lineWidth = Math.max(1.2, from * 0.16);
		g.beginPath();
		(a[0][1] < b[0][1] ? a : b).forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
		g.stroke();
		g.restore();
	}

	/* ---- Both branches, in one picture a little bigger than the window ---- */
	const PAD = 40;
	const branches = canvas((w + PAD * 2) * res, (h + PAD * 2) * res);
	/** Where petals come loose. */
	const blooms: P[] = [];
	{
		const g = branches.getContext('2d')!;
		g.scale(res, res);
		g.translate(PAD, PAD);
		const plan: { seed: number; width: number; main: P[] }[] = [
			{ seed: 12, width: 34, main: [[1.04, 0.3], [0.93, 0.2], [0.83, 0.215], [0.73, 0.13], [0.62, 0.15], [0.52, 0.09]] },
			{ seed: 31, width: 20, main: [[-0.03, 0.86], [0.06, 0.8], [0.15, 0.83], [0.25, 0.77], [0.33, 0.79]] }
		];
		for (const { seed, width, main } of plan) {
			const r = rng(seed);
			const { limbs, tips } = grow(main.map(([x, y]): P => [x * w, y * h]), width * u, r);
			const front = Array.from({ length: 14 }, () => blossom(30 * u, LIT, r));
			const behind = Array.from({ length: 6 }, () => blossom(26 * u, SHADED, r));
			const put = (from: HTMLCanvasElement[], x: number, y: number, scale: number) => {
				const picture = from[Math.floor(r() * from.length)];
				const size = (picture.width / res) * scale;
				g.drawImage(picture, x - size / 2, y - size / 2, size, size);
			};
			for (const t of tips) if (r() < 0.75) put(behind, t.x + (r() - 0.5) * 40 * u, t.y + (r() - 0.5) * 34 * u, 0.75 + r() * 0.35);
			for (const limb of limbs) wood(g, limb);
			for (const t of tips) {
				blooms.push([t.x, t.y]);
				// Buds on thin stems, past the end of the twig.
				for (let i = 0; i < 2; i++) {
					if (r() < 0.4) continue;
					const a = t.a + (r() - 0.5) * 1.7;
					const d = (30 + r() * 24) * u;
					const x = t.x + Math.cos(a) * d, y = t.y + Math.sin(a) * d + 6 * u;
					g.strokeStyle = STEM;
					g.lineWidth = 1.7 * u;
					g.beginPath();
					g.moveTo(t.x, t.y);
					g.quadraticCurveTo(t.x + Math.cos(a) * d * 0.6, t.y + Math.sin(a) * d * 0.4, x, y);
					g.stroke();
					g.save();
					g.translate(x, y);
					g.rotate(a + Math.PI / 2 + (r() - 0.5) * 0.5);
					g.fillStyle = BUD;
					g.beginPath();
					g.ellipse(0, -5 * u, 5.6 * u, 8.6 * u, 0, 0, TAU);
					g.fill();
					g.fillStyle = STEM;
					g.beginPath();
					g.ellipse(0, 1.5 * u, 3.6 * u, 4.4 * u, 0, 0, TAU);
					g.fill();
					g.restore();
				}
				for (let i = 0; i < t.n; i++) {
					const a = (i / t.n) * TAU + r() * 1.4;
					const d = (i ? 17 + r() * 17 : 0) * u;
					put(front, t.x + Math.cos(a) * d, t.y + Math.sin(a) * d * 0.85, 0.62 + r() * 0.48);
				}
			}
		}
	}

	/* ---- Falling petals ---- */
	const r = rng(3);
	/** Each color twice: crisp, and out of focus (many faint copies a little apart). */
	const petalPictures = [['#ffd9e5', '#f58bb0'], ['#ffb9cf', '#e0658f'], ['#fff0f4', '#ffb3cb']].map(([tip, base]) =>
		[false, true].map((soft) => {
			const size = 96;
			const c = canvas(size, size);
			const g = c.getContext('2d')!;
			g.translate(size / 2, size * 0.82);
			g.scale(size * 0.62, size * 0.62);
			const fill = g.createLinearGradient(0, 0, 0, -1);
			fill.addColorStop(0, base);
			fill.addColorStop(1, tip);
			g.fillStyle = fill;
			if (!soft) g.fill(LOOSE);
			else {
				g.globalAlpha = 0.045;
				for (let i = 0; i < 60; i++) {
					// Spread evenly over a disc (each copy turned by the golden angle).
					const d = 0.17 * Math.sqrt(i / 60), a = i * 2.4;
					g.save();
					g.translate(Math.cos(a) * d, Math.sin(a) * d);
					g.fill(LOOSE);
					g.restore();
				}
			}
			return c;
		})
	);
	const count = Math.round(clamp(((w * h) / 1e6) * 42, 22, 90));
	const petals = Array.from({ length: count }, (_, i) => {
		const close = i < count * 0.07;
		/** How near it is: bigger and quicker close by. */
		const z = close ? 2.3 + r() : 0.45 + r() * 0.75;
		const from: P = !close && r() < 0.6 ? blooms[Math.floor(r() * blooms.length)] : [r() * w * 1.25, -40];
		return {
			x: from[0] + (r() - 0.5) * 220 * u, y: from[1], z, close,
			picture: petalPictures[Math.floor(r() * petalPictures.length)][close ? 1 : 0],
			/** Seconds from coming loose until it would be past the bottom, and where in that it starts. */
			life: (h + 160) / (30 * u * (0.55 + z * 0.5)), at: r(),
			phase: r() * TAU, turn: r() * TAU, quick: 0.7 + r() * 0.6
		};
	}).sort((a, b) => a.z - b.z);

	return {
		still(ctx) {
			const sky = ctx.createLinearGradient(0, 0, 0, h);
			sky.addColorStop(0, '#140a22');
			sky.addColorStop(0.5, '#2a1033');
			sky.addColorStop(1, '#4b1a3f');
			ctx.fillStyle = sky;
			ctx.fillRect(0, 0, w, h);
			const s = rng(8);
			for (let i = 0; i < 110; i++) {
				ctx.fillStyle = `rgb(255 225 240 / ${0.15 + s() * 0.5})`;
				ctx.beginPath();
				ctx.arc(s() * w, s() * h * 0.75, (0.5 + s() * 1.1) * u, 0, TAU);
				ctx.fill();
			}
			// The moon and its glow (faded on a curve, so the glow has no edge).
			// High enough that the big pictures on Home and title pages cover it, and no poster's name is over it.
			const x = w * 0.72, y = h * 0.208;
			const size = Math.min(h * 0.2, w * 0.3);
			const glow = ctx.createRadialGradient(x, y, 0, x, y, size * 4.2);
			for (let i = 0; i <= 20; i++) glow.addColorStop(i / 20, `rgb(255 140 185 / ${0.75 * Math.pow(1 - i / 20, 3)})`);
			ctx.fillStyle = glow;
			ctx.fillRect(0, 0, w, h);
			const disc = ctx.createRadialGradient(x - size * 0.3, y - size * 0.35, size * 0.1, x, y, size);
			disc.addColorStop(0, '#fff6f2');
			disc.addColorStop(1, '#ffcfd8');
			ctx.fillStyle = disc;
			ctx.beginPath();
			ctx.arc(x, y, size, 0, TAU);
			ctx.fill();
		},
		frame(ctx, t) {
			// The branches move as if held beyond the right edge.
			ctx.save();
			ctx.translate(w, h * 0.4);
			ctx.rotate(0.006 * Math.sin(t * 0.42) + 0.0021 * Math.sin(t * 0.97 + 1));
			ctx.translate(-w, -h * 0.4);
			ctx.drawImage(branches, -PAD, -PAD, w + PAD * 2, h + PAD * 2);
			ctx.restore();
			for (const p of petals) {
				const age = ((t / p.life + p.at) % 1) * p.life;
				const x = p.x - age * 17 * u * (0.5 + p.z * 0.4) + Math.sin(age * 0.8 * p.quick + p.phase) * 34 * u;
				const y = p.y + age * 30 * u * (0.55 + p.z * 0.5);
				if (y > h + 60 || x < -80 || x > w + 80) continue;
				const size = 36 * u * p.z;
				ctx.save();
				ctx.globalAlpha = Math.min(1, age * 1.5) * (p.close ? 0.5 : 0.55 + Math.min(0.45, p.z * 0.4));
				ctx.translate(x, y);
				ctx.rotate(p.turn + Math.sin(age * 0.7 * p.quick + p.phase) * 1.1 + age * 0.12);
				ctx.scale(0.3 + 0.7 * Math.abs(Math.cos(age * 0.95 * p.quick + p.phase)), 1);
				ctx.drawImage(p.picture, -size / 2, -size / 2, size, size);
				ctx.restore();
			}
		}
	};
};

/* ==========================================================================
   Noir: light through window blinds across the page, dust turning in it,
   drifting smoke, and film grain with the odd scratch.
   ========================================================================== */
const noir: SceneMaker = (w, h) => {
	const r = rng(23);
	// The light on the wall: a slanted window shape, cut into slats by the blinds.
	const top = -h * 0.06;
	const bottom = h * 0.98;
	const leftTop = w * 0.42, rightTop = w * 0.97;
	const shift = w * 0.22;
	const pitch = Math.max(26, h / 22);
	const lit = 0.6;
	const edgeAt = (y: number) => {
		const p = (y - top) / (bottom - top);
		return { left: leftTop + shift * p, right: rightTop + shift * p };
	};
	/** How much light is at (x, y): inside the window and on a slat, with soft edges. */
	const lightAt = (x: number, y: number) => {
		if (y < top || y > bottom) return 0;
		const { left, right } = edgeAt(y);
		const mid = (left + right) / 2;
		if (x < left || x > right || Math.abs(x - mid) < w * 0.012) return 0;
		const phase = (((y - top) % pitch) + pitch) % pitch / pitch;
		const slat = phase < lit ? Math.sin((phase / lit) * Math.PI) : 0;
		return slat * (1 - (y - top) / (bottom - top) * 0.7);
	};

	const motes = Array.from({ length: Math.round(clamp((w * h) / 22000, 30, 90)) }, () => {
		const y = r() * h;
		const { left, right } = edgeAt(y);
		return { x: left + r() * (right - left), y, vx: (r() - 0.5) * 6, vy: (r() - 0.5) * 6, size: 0.6 + r() * 1.4, tw: r() * TAU };
	});
	const smoke = [0, 1, 2].map((i) => ({ sprite: smokeSprite(31 + i, 512, '210 205 195'), x: r() * w, y: h * (0.2 + r() * 0.6), size: Math.max(w, h) * (0.45 + r() * 0.3), speed: 6 + r() * 8, phase: r() * TAU }));

	// Film grain: one tile of noise, laid over the page at a new place every other frame.
	const grainTile = canvas(220, 220);
	{
		const g = grainTile.getContext('2d')!;
		const img = g.createImageData(220, 220);
		for (let i = 0; i < img.data.length; i += 4) {
			const v = r() < 0.5 ? 255 : 0;
			img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
			img.data[i + 3] = Math.floor(r() * r() * 255);
		}
		g.putImageData(img, 0, 0);
	}
	let grainPattern: CanvasPattern | null = null;
	let grainAt = [0, 0];
	let grainTick = 0;
	let scratch = { x: 0, until: -1 };
	let flash = -1;

	return {
		still(ctx) {
			const light = canvas(w, h);
			const g = light.getContext('2d')!;
			g.save();
			g.beginPath();
			const a = edgeAt(top), b = edgeAt(bottom);
			g.moveTo(a.left, top);
			g.lineTo(a.right, top);
			g.lineTo(b.right, bottom);
			g.lineTo(b.left, bottom);
			g.closePath();
			g.clip();
			const fade = g.createLinearGradient(0, top, 0, bottom);
			fade.addColorStop(0, 'rgb(255 244 222 / 16%)');
			fade.addColorStop(0.6, 'rgb(255 244 222 / 8%)');
			fade.addColorStop(1, 'rgb(255 244 222 / 2%)');
			g.fillStyle = fade;
			for (let y = top; y < bottom; y += pitch) g.fillRect(0, y, w, pitch * lit);
			// The window's middle bar.
			g.globalCompositeOperation = 'destination-out';
			g.lineWidth = w * 0.024;
			g.beginPath();
			g.moveTo((a.left + a.right) / 2, top);
			g.lineTo((b.left + b.right) / 2, bottom);
			g.stroke();
			g.restore();
			ctx.save();
			ctx.filter = 'blur(5px)';
			ctx.drawImage(light, 0, 0);
			ctx.restore();
			// The glass's glow, faintly, where the light comes from.
			const glow = ctx.createRadialGradient(w * 0.75, -h * 0.1, 0, w * 0.75, -h * 0.1, h * 0.9);
			glow.addColorStop(0, 'rgb(255 240 210 / 9%)');
			glow.addColorStop(1, 'rgb(255 240 210 / 0%)');
			ctx.fillStyle = glow;
			ctx.fillRect(0, 0, w, h);
		},
		// The light dims now and then, as if a cloud or a sign outside went by.
		stillOpacity: (t) => 0.82 + 0.12 * Math.sin(t * 0.37) + 0.06 * Math.sin(t * 1.3 + 1),
		frame(ctx, t, dt) {
			// Smoke drifting slowly across.
			for (const s of smoke) {
				s.x += s.speed * dt;
				if (s.x - s.size / 2 > w) s.x = -s.size / 2;
				ctx.globalAlpha = 0.05 + 0.02 * Math.sin(t * 0.2 + s.phase);
				ctx.drawImage(s.sprite, s.x - s.size / 2, s.y - s.size / 2 + Math.sin(t * 0.1 + s.phase) * 30, s.size, s.size * 0.6);
			}
			ctx.globalAlpha = 1;
			// Dust: only seen where the light falls on it.
			for (const m of motes) {
				m.vx += (r() - 0.5) * 8 * dt;
				m.vy += (r() - 0.5) * 8 * dt - 0.6 * dt;
				m.vx *= 0.99;
				m.vy *= 0.99;
				m.x += m.vx * dt;
				m.y += m.vy * dt;
				if (m.y < -10) m.y = h + 10;
				if (m.y > h + 10) m.y = -10;
				const { left, right } = edgeAt(m.y);
				if (m.x < left - 40) m.x = right;
				if (m.x > right + 40) m.x = left;
				const l = lightAt(m.x, m.y);
				if (l <= 0.02) continue;
				ctx.fillStyle = `rgb(240 214 150 / ${l * (0.55 + 0.35 * Math.sin(t * 2 + m.tw))})`;
				ctx.beginPath();
				ctx.arc(m.x, m.y, m.size, 0, TAU);
				ctx.fill();
			}
			// Grain, a scratch now and then, and a flicker.
			if (!grainPattern) grainPattern = ctx.createPattern(grainTile, 'repeat');
			if (++grainTick % 2 === 0) grainAt = [Math.floor(r() * 220), Math.floor(r() * 220)];
			if (grainPattern) {
				ctx.save();
				ctx.globalAlpha = 0.07;
				ctx.translate(grainAt[0], grainAt[1]);
				ctx.fillStyle = grainPattern;
				ctx.fillRect(-grainAt[0], -grainAt[1], w, h);
				ctx.restore();
			}
			if (t > scratch.until && r() < dt * 0.25) scratch = { x: r() * w, until: t + 0.12 + r() * 0.2 };
			if (t < scratch.until) {
				ctx.fillStyle = 'rgb(255 255 255 / 9%)';
				ctx.fillRect(scratch.x, 0, 1, h);
			}
			if (r() < dt * 0.3) flash = t + 0.06;
			if (t < flash) {
				ctx.fillStyle = 'rgb(255 250 235 / 1.6%)';
				ctx.fillRect(0, 0, w, h);
			}
		}
	};
};

/* ==========================================================================
   Synthwave: a striped sun setting between neon mountains, stars, and a
   glowing grid floor rolling toward you.
   ========================================================================== */
const synthwave: SceneMaker = (w, h) => {
	const r = rng(41);
	const horizon = Math.round(h * 0.7);
	const cx = w / 2;
	const stars = Array.from({ length: Math.round(clamp((w * h) / 9000, 60, 240)) }, () => ({ x: r() * w, y: Math.pow(r(), 1.3) * horizon * 0.85, s: r() < 0.1 ? 1.6 : 0.9, a: 0.25 + r() * 0.6, tw: r() < 0.3 ? 0.8 + r() * 2 : 0, p: r() * TAU }));
	let shooting = { x: 0, y: 0, t: -10 };

	return {
		still(ctx) {
			// The sky lighting up toward the horizon.
			let g = ctx.createLinearGradient(0, 0, 0, horizon);
			g.addColorStop(0, 'rgb(22 11 46 / 0%)');
			g.addColorStop(0.55, 'rgb(90 30 120 / 18%)');
			g.addColorStop(1, 'rgb(255 79 170 / 30%)');
			ctx.fillStyle = g;
			ctx.fillRect(0, 0, w, horizon);

			// The sun, cut by bands that thicken toward the bottom.
			const R = Math.min(w, h) * 0.2;
			const sunY = horizon - R * 0.55;
			const sun = canvas(R * 2 + 200, R * 2 + 200);
			const s = sun.getContext('2d')!;
			const o = R + 100;
			g = s.createLinearGradient(0, o - R, 0, o + R);
			g.addColorStop(0, '#ffe27a');
			g.addColorStop(0.45, '#ff8a6a');
			g.addColorStop(0.75, '#ff4fa8');
			g.addColorStop(1, '#b13cff');
			s.fillStyle = g;
			s.beginPath();
			s.arc(o, o, R, 0, TAU);
			s.fill();
			s.globalCompositeOperation = 'destination-out';
			for (let i = 0; i < 8; i++) {
				const y = o - R * 0.1 + i * R * 0.135;
				s.fillRect(0, y, sun.width, 2 + i * 1.8);
			}
			const sunGlow = glowSprite(256, [[0, 'rgb(255 120 190 / 55%)'], [0.5, 'rgb(255 79 216 / 18%)'], [1, 'rgb(255 79 216 / 0%)']]);
			ctx.save();
			ctx.beginPath();
			ctx.rect(0, 0, w, horizon);
			ctx.clip();
			ctx.drawImage(sunGlow, cx - R * 2.2, sunY - R * 2.2, R * 4.4, R * 4.4);
			ctx.globalAlpha = 0.78;
			ctx.drawImage(sun, cx - o, sunY - o);
			ctx.restore();

			// Mountains on each side, dark with a neon edge and a few wire lines.
			const range = (from: number, to: number, seed: number, height: number) => {
				const rr = rng(seed);
				const pts: [number, number][] = [[from, horizon]];
				const steps = 9;
				for (let i = 1; i < steps; i++) pts.push([from + ((to - from) * i) / steps + (rr() - 0.5) * 20, horizon - height * (0.35 + rr() * 0.65)]);
				pts.push([to, horizon]);
				ctx.fillStyle = 'rgb(24 10 52 / 96%)';
				ctx.beginPath();
				pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
				ctx.closePath();
				ctx.fill();
				ctx.strokeStyle = 'rgb(45 226 230 / 22%)';
				ctx.lineWidth = 1;
				for (let i = 1; i < pts.length - 1; i++) {
					ctx.beginPath();
					ctx.moveTo(pts[i][0], pts[i][1]);
					ctx.lineTo((pts[i][0] + pts[i + 1][0]) / 2 + (rr() - 0.5) * 30, horizon);
					ctx.stroke();
				}
				ctx.save();
				ctx.shadowColor = '#ff4fd8';
				ctx.shadowBlur = 12;
				ctx.strokeStyle = 'rgb(255 79 216 / 85%)';
				ctx.lineWidth = 1.6;
				ctx.beginPath();
				pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
				ctx.stroke();
				ctx.restore();
			};
			const mh = Math.min(h * 0.17, 170);
			range(-20, w * 0.34, 3, mh);
			range(w * 0.66, w + 20, 8, mh * 0.85);

			// The floor, and a bright line where it meets the sky.
			g = ctx.createLinearGradient(0, horizon, 0, h);
			g.addColorStop(0, 'rgb(40 8 60 / 75%)');
			g.addColorStop(1, 'rgb(12 4 30 / 40%)');
			ctx.fillStyle = g;
			ctx.fillRect(0, horizon, w, h - horizon);
			ctx.save();
			ctx.shadowColor = '#ff4fd8';
			ctx.shadowBlur = 16;
			ctx.fillStyle = 'rgb(255 140 230 / 85%)';
			ctx.fillRect(0, horizon - 1, w, 2);
			ctx.restore();
		},
		frame(ctx, t) {
			// Stars, some twinkling.
			for (const s of stars) {
				const a = s.tw ? s.a * (0.55 + 0.45 * Math.sin(t * s.tw + s.p)) : s.a;
				ctx.fillStyle = `rgb(246 236 255 / ${a})`;
				ctx.fillRect(s.x, s.y, s.s, s.s);
			}
			// Now and then a shooting star.
			if (t - shooting.t > 9 && Math.random() < 0.004) shooting = { x: w * (0.1 + Math.random() * 0.6), y: horizon * (0.05 + Math.random() * 0.3), t };
			const st = t - shooting.t;
			if (st < 0.9) {
				const x = shooting.x + st * 520, y = shooting.y + st * 160;
				const g = ctx.createLinearGradient(x - 120, y - 37, x, y);
				g.addColorStop(0, 'rgb(255 255 255 / 0%)');
				g.addColorStop(1, `rgb(255 255 255 / ${0.8 * (1 - st / 0.9)})`);
				ctx.strokeStyle = g;
				ctx.lineWidth = 1.4;
				ctx.beginPath();
				ctx.moveTo(x - 120, y - 37);
				ctx.lineTo(x, y);
				ctx.stroke();
			}
			// The grid, rolling toward you.
			const depth = h - horizon;
			const offset = (t * 0.45) % 1;
			ctx.lineWidth = 1.2;
			for (let k = 1; k < 34; k++) {
				const z = k - offset;
				if (z < 0.35) continue;
				const y = horizon + depth / z;
				if (y > h + 2) continue;
				const fade = clamp(((y - horizon) / depth) * 5, 0, 1);
				ctx.strokeStyle = `rgb(255 79 216 / ${0.55 * fade})`;
				ctx.beginPath();
				ctx.moveTo(0, y);
				ctx.lineTo(w, y);
				ctx.stroke();
			}
			const spread = w / 9;
			for (let i = -24; i <= 24; i++) {
				const bottomX = cx + i * spread * 1.6;
				const g = ctx.createLinearGradient(0, horizon, 0, h);
				g.addColorStop(0, 'rgb(255 79 216 / 0%)');
				g.addColorStop(0.25, 'rgb(255 79 216 / 35%)');
				g.addColorStop(1, 'rgb(45 226 230 / 50%)');
				ctx.strokeStyle = g;
				ctx.beginPath();
				ctx.moveTo(cx + i * 6, horizon);
				ctx.lineTo(bottomX, h);
				ctx.stroke();
			}
		}
	};
};

/* ==========================================================================
   Arcade: a pixel night: stars scrolling by in three layers, a blocky moon,
   stepped hills and a CRT's refresh bar rolling down.
   ========================================================================== */
const pixel: SceneMaker = (w, h) => {
	const r = rng(57);
	const P = 4;
	const snap = (v: number) => Math.round(v / P) * P;
	const layers = [
		{ speed: 5, size: P, alpha: 0.35, n: 0.6 },
		{ speed: 11, size: P, alpha: 0.55, n: 0.35 },
		{ speed: 22, size: P * 2, alpha: 0.75, n: 0.12 }
	].map((l) => ({ ...l, stars: Array.from({ length: Math.round(((w * h) / 9000) * l.n) + 8 }, () => ({ x: r() * w, y: r() * h * 0.72, tw: r() * TAU })) }));
	let comet = { x: 0, y: 0, t: -10 };

	return {
		still(ctx) {
			// The moon: a blocky circle with craters.
			const mr = 11;
			const mx = snap(w * 0.82), my = snap(h * 0.16);
			for (let gy = -mr; gy <= mr; gy++)
				for (let gx = -mr; gx <= mr; gx++) {
					const d = Math.hypot(gx, gy);
					if (d > mr) continue;
					const crater = Math.hypot(gx + 4, gy - 3) < 2.6 || Math.hypot(gx - 3, gy + 4) < 1.8 || Math.hypot(gx - 4, gy - 4) < 1.3;
					const edge = d > mr - 1.2;
					ctx.fillStyle = crater ? 'rgb(120 200 140 / 45%)' : edge ? 'rgb(200 255 210 / 45%)' : 'rgb(200 255 210 / 62%)';
					ctx.fillRect(mx + gx * P, my + gy * P, P, P);
				}
			// A soft glow round it.
			const glow = glowSprite(256, [[0, 'rgb(61 255 110 / 18%)'], [1, 'rgb(61 255 110 / 0%)']]);
			ctx.drawImage(glow, mx - 200, my - 200, 400, 400);
			// Hills in steps, far and near, the near ones lit along the top.
			const hill = (seed: number, base: number, amp: number, color: string, edge?: string) => {
				const ridgeY = ridge(seed, amp, w * 0.9);
				for (let x = 0; x < w; x += P * 2) {
					const top = snap(h - base - ridgeY(x));
					ctx.fillStyle = color;
					ctx.fillRect(x, top, P * 2, h - top);
					if (edge) {
						ctx.fillStyle = edge;
						ctx.fillRect(x, top, P * 2, P);
					}
				}
			};
			hill(4, h * 0.08, h * 0.12, 'rgb(14 46 24 / 85%)');
			hill(6, h * 0.02, h * 0.07, 'rgb(6 24 12 / 95%)', 'rgb(61 255 110 / 40%)');
		},
		frame(ctx, t) {
			for (const l of layers) {
				for (const s of l.stars) {
					const x = snap(((s.x - t * l.speed) % w + w) % w);
					const a = l.alpha * (0.6 + 0.4 * Math.sin(t * 1.5 + s.tw));
					ctx.fillStyle = `rgb(200 255 210 / ${a})`;
					ctx.fillRect(x, snap(s.y), l.size, l.size);
					if (l.size > P) {
						// The big ones twinkle as a little cross.
						ctx.fillStyle = `rgb(200 255 210 / ${a * 0.5})`;
						ctx.fillRect(x - P, snap(s.y) + P / 2, l.size + P * 2, P);
					}
				}
			}
			// A comet now and then, its tail in blocks.
			if (t - comet.t > 8 && Math.random() < 0.005) comet = { x: w * (0.2 + Math.random() * 0.7), y: h * (0.05 + Math.random() * 0.2), t };
			const ct = t - comet.t;
			if (ct < 1.6) {
				for (let i = 0; i < 9; i++) {
					const back = ct * 260 - i * 12;
					if (back < 0) continue;
					ctx.fillStyle = `rgb(220 255 225 / ${(1 - i / 9) * (1 - ct / 1.6)})`;
					ctx.fillRect(snap(comet.x - back), snap(comet.y + back * 0.45), P * (i < 2 ? 2 : 1), P * (i < 2 ? 2 : 1));
				}
			}
			// The CRT's refresh bar.
			const barH = h * 0.18;
			const y = ((t / 7) % 1) * (h + barH) - barH;
			const g = ctx.createLinearGradient(0, y, 0, y + barH);
			g.addColorStop(0, 'rgb(61 255 110 / 0%)');
			g.addColorStop(0.5, 'rgb(61 255 110 / 4%)');
			g.addColorStop(1, 'rgb(61 255 110 / 0%)');
			ctx.fillStyle = g;
			ctx.fillRect(0, y, w, barH);
		}
	};
};

/* ==========================================================================
   Blueprint: a drawing sheet: a numbered border and a title block, and parts
   (a film reel, a gear, a flange, a bracket) drafted line by line, then faded.
   ========================================================================== */
type Stroke = { pts: [number, number][]; kind: 'main' | 'dim' | 'center' };
type Part = { strokes: Stroke[]; labels: { x: number; y: number; text: string; size: number }[]; length: number };

function circlePts(cx: number, cy: number, rad: number, from = 0, to = TAU, n = 72): [number, number][] {
	const pts: [number, number][] = [];
	const steps = Math.max(8, Math.round((n * Math.abs(to - from)) / TAU));
	for (let i = 0; i <= steps; i++) {
		const a = from + ((to - from) * i) / steps;
		pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
	}
	return pts;
}
const strokeLength = (pts: [number, number][]) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/** A dimension: the line with arrows, its two extension lines and the measurement. */
function dimension(x1: number, y1: number, x2: number, y2: number, text: string, strokes: Stroke[], labels: Part['labels']) {
	const a = Math.atan2(y2 - y1, x2 - x1);
	const head = (x: number, y: number, dir: number): [number, number][] => [
		[x + Math.cos(dir + 0.35) * 8, y + Math.sin(dir + 0.35) * 8],
		[x, y],
		[x + Math.cos(dir - 0.35) * 8, y + Math.sin(dir - 0.35) * 8]
	];
	strokes.push({ pts: [[x1, y1], [x2, y2]], kind: 'dim' }, { pts: head(x1, y1, a), kind: 'dim' }, { pts: head(x2, y2, a + Math.PI), kind: 'dim' });
	labels.push({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 7, text, size: 11 });
}

function makePart(kind: number, cx: number, cy: number, R: number, r: () => number): Part {
	const strokes: Stroke[] = [];
	const labels: Part['labels'] = [];
	const mm = (v: number) => String(Math.round(v / 2) * 2);
	const centerLines = (ext: number) => {
		strokes.push({ pts: [[cx - ext, cy], [cx + ext, cy]], kind: 'center' }, { pts: [[cx, cy - ext], [cx, cy + ext]], kind: 'center' });
	};
	if (kind === 0) {
		// A film reel.
		strokes.push({ pts: circlePts(cx, cy, R), kind: 'main' }, { pts: circlePts(cx, cy, R * 0.93), kind: 'main' });
		for (let i = 0; i < 6; i++) {
			const a = (i / 6) * TAU + Math.PI / 6;
			strokes.push({ pts: circlePts(cx + Math.cos(a) * R * 0.56, cy + Math.sin(a) * R * 0.56, R * 0.22, 0, TAU, 40), kind: 'main' });
		}
		strokes.push({ pts: circlePts(cx, cy, R * 0.17, 0, TAU, 32), kind: 'main' }, { pts: circlePts(cx, cy, R * 0.07, 0, TAU, 20), kind: 'main' });
		centerLines(R * 1.15);
		dimension(cx - R, cy + R * 1.32, cx + R, cy + R * 1.32, `Ø ${mm(R * 2)}`, strokes, labels);
		labels.push({ x: cx, y: cy - R * 1.28, text: 'REEL · 35 MM', size: 12 });
	} else if (kind === 1) {
		// A gear: teeth round the edge, a hub and a keyed bore.
		const n = 14 + Math.floor(r() * 6);
		const root = R * 0.84;
		const pts: [number, number][] = [];
		for (let i = 0; i <= n; i++) {
			const a = (i / n) * TAU;
			const p = TAU / n;
			for (const [da, rad] of [[0, root], [p * 0.18, R], [p * 0.48, R], [p * 0.66, root]] as const) pts.push([cx + Math.cos(a + da) * rad, cy + Math.sin(a + da) * rad]);
		}
		strokes.push({ pts, kind: 'main' }, { pts: circlePts(cx, cy, R * 0.74), kind: 'center' }, { pts: circlePts(cx, cy, R * 0.34, 0, TAU, 40), kind: 'main' });
		const b = R * 0.13;
		strokes.push({ pts: [...circlePts(cx, cy, b, -Math.PI / 2 + 0.5, Math.PI * 1.5 - 0.5, 30), [cx - b * 0.48, cy - b * 1.35], [cx + b * 0.48, cy - b * 1.35], [cx + Math.cos(-Math.PI / 2 + 0.5) * b, cy + Math.sin(-Math.PI / 2 + 0.5) * b]], kind: 'main' });
		centerLines(R * 1.15);
		dimension(cx - R, cy + R * 1.32, cx + R, cy + R * 1.32, `Ø ${mm(R * 2)}`, strokes, labels);
		labels.push({ x: cx, y: cy - R * 1.28, text: `GEAR · ${n} TEETH`, size: 12 });
	} else if (kind === 2) {
		// A flange: a ring of bolt holes on its pitch circle.
		strokes.push({ pts: circlePts(cx, cy, R), kind: 'main' }, { pts: circlePts(cx, cy, R * 0.5), kind: 'main' }, { pts: circlePts(cx, cy, R * 0.76), kind: 'center' });
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * TAU;
			strokes.push({ pts: circlePts(cx + Math.cos(a) * R * 0.76, cy + Math.sin(a) * R * 0.76, R * 0.08, 0, TAU, 18), kind: 'main' });
		}
		centerLines(R * 1.15);
		dimension(cx - R * 0.76, cy + R * 1.32, cx + R * 0.76, cy + R * 1.32, `PCD ${mm(R * 1.52)}`, strokes, labels);
		labels.push({ x: cx, y: cy - R * 1.28, text: 'FLANGE · 8 HOLES', size: 12 });
	} else {
		// A bracket, seen from the side, with a rounded inside corner and a hole.
		const x0 = cx - R, y0 = cy - R * 0.9, t = R * 0.32;
		const pts: [number, number][] = [[x0, y0], [x0 + t, y0], [x0 + t, cy + R * 0.9 - t - t * 0.6]];
		pts.push(...circlePts(x0 + t + t * 0.6, cy + R * 0.9 - t - t * 0.6, t * 0.6, Math.PI, Math.PI / 2, 16).slice(1));
		pts.push([cx + R, cy + R * 0.9 - t], [cx + R, cy + R * 0.9], [x0, cy + R * 0.9], [x0, y0]);
		strokes.push({ pts, kind: 'main' }, { pts: circlePts(x0 + t / 2, y0 + R * 0.45, t * 0.26, 0, TAU, 20), kind: 'main' });
		strokes.push({ pts: [[x0 + t / 2, y0 + R * 0.45 - t * 0.6], [x0 + t / 2, y0 + R * 0.45 + t * 0.6]], kind: 'center' }, { pts: [[x0 - t * 0.3, y0 + R * 0.45], [x0 + t * 1.3, y0 + R * 0.45]], kind: 'center' });
		dimension(x0, cy + R * 1.25, cx + R, cy + R * 1.25, mm(R * 2), strokes, labels);
		dimension(cx + R * 1.25, cy + R * 0.9, cx + R * 1.25, y0, mm(R * 1.8), strokes, labels);
		labels.push({ x: cx, y: y0 - R * 0.32, text: 'BRACKET · SIDE', size: 12 });
	}
	return { strokes, labels, length: strokes.reduce((sum, s) => sum + strokeLength(s.pts), 0) };
}

const blueprint: SceneMaker = (w, h) => {
	const r = rng(73);
	const inset = 16;
	const R = clamp(Math.min(w, h) * 0.11, 60, 120);
	// Places for drawings, kept apart; each drawing takes a free one.
	const spots: [number, number][] = [];
	for (const fy of [0.3, 0.68]) for (const fx of [0.14, 0.38, 0.62, 0.86]) spots.push([w * fx, h * fy]);
	type Drawing = { part: Part; spot: number; start: number };
	const drawings: Drawing[] = [];
	let nextAt = 0.5;
	let kind = Math.floor(r() * 4);
	const DRAW = 7, HOLD = 14, FADE = 3;

	const font = (size: number, stencil = false) => `${size}px ${stencil ? "'Saira Stencil One', Impact" : "'IBM Plex Sans', system-ui"}, sans-serif`;

	return {
		still(ctx) {
			ctx.strokeStyle = 'rgb(232 241 255 / 28%)';
			ctx.fillStyle = 'rgb(232 241 255 / 34%)';
			ctx.lineWidth = 1;
			ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
			ctx.strokeRect(inset + 6, inset + 6, w - inset * 2 - 12, h - inset * 2 - 12);
			// The sheet's zones: numbers across, letters down.
			ctx.font = font(10);
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			const cols = Math.max(4, Math.round(w / 220));
			for (let i = 0; i < cols; i++) {
				const x = inset + ((w - inset * 2) * (i + 0.5)) / cols;
				ctx.fillText(String(i + 1), x, inset + 3);
				ctx.fillText(String(i + 1), x, h - inset - 3);
				if (i) {
					const xl = inset + ((w - inset * 2) * i) / cols;
					ctx.beginPath();
					ctx.moveTo(xl, inset);
					ctx.lineTo(xl, inset + 6);
					ctx.moveTo(xl, h - inset);
					ctx.lineTo(xl, h - inset - 6);
					ctx.stroke();
				}
			}
			const rows = Math.max(3, Math.round(h / 220));
			for (let i = 0; i < rows; i++) {
				const y = inset + ((h - inset * 2) * (i + 0.5)) / rows;
				const letter = String.fromCharCode(65 + i);
				ctx.fillText(letter, inset + 3, y);
				ctx.fillText(letter, w - inset - 3, y);
			}
			// The title block, bottom right.
			const bw = Math.min(380, w * 0.4), bh = 96;
			const bx = w - inset - 6 - bw, by = h - inset - 6 - bh;
			ctx.strokeRect(bx, by, bw, bh);
			ctx.beginPath();
			ctx.moveTo(bx, by + 44);
			ctx.lineTo(bx + bw, by + 44);
			ctx.moveTo(bx, by + 70);
			ctx.lineTo(bx + bw, by + 70);
			ctx.moveTo(bx + bw * 0.5, by + 44);
			ctx.lineTo(bx + bw * 0.5, by + bh);
			ctx.stroke();
			ctx.textAlign = 'left';
			ctx.font = font(30, true);
			ctx.fillStyle = 'rgb(232 241 255 / 42%)';
			ctx.fillText('CATALOG', bx + 12, by + 23);
			ctx.font = font(9);
			ctx.fillStyle = 'rgb(232 241 255 / 34%)';
			ctx.textAlign = 'right';
			ctx.fillText('DWG NO. CAT-0001', bx + bw - 10, by + 16);
			ctx.fillText('REV A', bx + bw - 10, by + 31);
			ctx.textAlign = 'left';
			const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase();
			ctx.fillText('SCALE 1:1', bx + 10, by + 57);
			ctx.fillText(`DATE ${today}`, bx + bw * 0.5 + 10, by + 57);
			ctx.fillText('SHEET 1 OF 1', bx + 10, by + 83);
			ctx.fillText('ALL SIZES IN MM', bx + bw * 0.5 + 10, by + 83);
		},
		frame(ctx, t) {
			// Start a new drawing in a free spot now and then (three at most).
			if (t >= nextAt && drawings.length < 3) {
				const free = spots.map((_, i) => i).filter((i) => !drawings.some((d) => d.spot === i));
				const spot = free[Math.floor(r() * free.length)];
				const [sx, sy] = spots[spot];
				drawings.push({ part: makePart(kind, sx + (r() - 0.5) * 40, sy + (r() - 0.5) * 30, R * (0.85 + r() * 0.3), r), spot, start: t });
				kind = (kind + 1 + Math.floor(r() * 2)) % 4;
				nextAt = t + 5 + r() * 3;
			}
			for (let i = drawings.length - 1; i >= 0; i--) {
				const d = drawings[i];
				const age = t - d.start;
				if (age > DRAW + HOLD + FADE) {
					drawings.splice(i, 1);
					continue;
				}
				const alpha = age > DRAW + HOLD ? 1 - (age - DRAW - HOLD) / FADE : 1;
				let left = (clamp(age / DRAW, 0, 1) * d.part.length);
				for (const s of d.part.strokes) {
					if (left <= 0) break;
					ctx.strokeStyle = s.kind === 'dim' ? `rgb(255 210 63 / ${0.5 * alpha})` : `rgb(232 241 255 / ${(s.kind === 'center' ? 0.3 : 0.5) * alpha})`;
					ctx.lineWidth = s.kind === 'main' ? 1.3 : 0.9;
					ctx.setLineDash(s.kind === 'center' ? [12, 4, 2, 4] : []);
					ctx.beginPath();
					ctx.moveTo(s.pts[0][0], s.pts[0][1]);
					for (let k = 1; k < s.pts.length; k++) {
						const seg = Math.hypot(s.pts[k][0] - s.pts[k - 1][0], s.pts[k][1] - s.pts[k - 1][1]);
						if (seg >= left) {
							const f = left / seg;
							ctx.lineTo(s.pts[k - 1][0] + (s.pts[k][0] - s.pts[k - 1][0]) * f, s.pts[k - 1][1] + (s.pts[k][1] - s.pts[k - 1][1]) * f);
							left = 0;
							break;
						}
						ctx.lineTo(s.pts[k][0], s.pts[k][1]);
						left -= seg;
					}
					ctx.stroke();
				}
				ctx.setLineDash([]);
				// The words come in once the lines are done.
				const words = clamp((age - DRAW + 0.5) / 1.2, 0, 1) * alpha;
				if (words > 0) {
					ctx.textAlign = 'center';
					ctx.textBaseline = 'middle';
					for (const l of d.part.labels) {
						ctx.font = font(l.size);
						ctx.fillStyle = `rgb(232 241 255 / ${0.55 * words})`;
						ctx.fillText(l.text, l.x, l.y);
					}
				}
			}
		}
	};
};

/* ==========================================================================
   Ember: sparks rising from a glow at the bottom, flickering and cooling as
   they climb, a few big soft ones close by, and smoke.
   ========================================================================== */
const ember: SceneMaker = (w, h) => {
	const r = rng(89);
	const dot = glowSprite(64, [[0, 'rgb(255 236 190 / 100%)'], [0.18, 'rgb(255 170 70 / 90%)'], [0.45, 'rgb(255 100 20 / 35%)'], [1, 'rgb(255 80 10 / 0%)']]);
	const soft = glowSprite(128, [[0, 'rgb(255 150 60 / 55%)'], [0.6, 'rgb(255 110 30 / 20%)'], [1, 'rgb(255 90 20 / 0%)']]);
	type Spark = { x: number; y: number; vy: number; size: number; life: number; age: number; sway: number; swaySpeed: number; flicker: number };
	const newSpark = (anywhere: boolean): Spark => {
		const life = 4 + r() * 7;
		return { x: r() * w, y: anywhere ? h * (0.3 + r() * 0.75) : h + 10, vy: 22 + r() * 55, size: 0.8 + r() * 2.2, life, age: anywhere ? r() * life : 0, sway: r() * TAU, swaySpeed: 0.8 + r() * 1.8, flicker: r() * TAU };
	};
	const sparks = Array.from({ length: Math.round(clamp((w * h) / 11000, 50, 180)) }, () => newSpark(true));
	const near = Array.from({ length: 9 }, () => ({ x: r() * w, y: h * (0.4 + r() * 0.7), size: 30 + r() * 70, vy: 8 + r() * 12, phase: r() * TAU }));
	const smoke = [0, 1, 2, 3].map((i) => ({ sprite: smokeSprite(97 + i, 400, '120 100 90'), x: r() * w, y: h * (0.3 + r() * 0.8), size: Math.max(w, h) * (0.35 + r() * 0.25), vy: 6 + r() * 8 }));

	return {
		still(ctx) {
			// The fire's glow along the bottom.
			const g = ctx.createLinearGradient(0, h, 0, h * 0.45);
			g.addColorStop(0, 'rgb(255 90 20 / 26%)');
			g.addColorStop(0.35, 'rgb(255 70 10 / 9%)');
			g.addColorStop(1, 'rgb(255 70 10 / 0%)');
			ctx.fillStyle = g;
			ctx.fillRect(0, h * 0.45, w, h * 0.55);
			for (let i = 0; i < 5; i++) {
				const x = w * (0.1 + i * 0.2 + (r() - 0.5) * 0.08);
				const s = Math.max(w * 0.35, 420);
				ctx.drawImage(soft, x - s / 2, h - s * 0.32, s, s * 0.64);
			}
		},
		stillOpacity: (t) => 0.8 + 0.12 * Math.sin(t * 1.1) + 0.08 * Math.sin(t * 2.7 + 2),
		frame(ctx, t, dt) {
			for (const s of smoke) {
				s.y -= s.vy * dt;
				if (s.y + s.size < 0) s.y = h + s.size * 0.3;
				ctx.globalAlpha = 0.05;
				ctx.drawImage(s.sprite, s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
			}
			ctx.globalCompositeOperation = 'lighter';
			for (const n of near) {
				n.y -= n.vy * dt;
				if (n.y + n.size < 0) n.y = h + n.size;
				ctx.globalAlpha = 0.16 + 0.08 * Math.sin(t * 0.9 + n.phase);
				ctx.drawImage(soft, n.x + Math.sin(t * 0.3 + n.phase) * 40 - n.size / 2, n.y - n.size / 2, n.size, n.size);
			}
			for (let i = 0; i < sparks.length; i++) {
				const s = sparks[i];
				s.age += dt;
				if (s.age > s.life || s.y < -20) {
					sparks[i] = newSpark(false);
					continue;
				}
				s.sway += s.swaySpeed * dt;
				s.y -= s.vy * dt;
				s.x += Math.sin(s.sway) * 18 * dt;
				// Bright and hot at first, dimmer and redder as it cools.
				const cool = s.age / s.life;
				const flick = 0.7 + 0.3 * Math.sin(t * 14 + s.flicker);
				ctx.globalAlpha = clamp((1 - cool) * 1.4, 0, 1) * flick * clamp(s.age * 3, 0, 1);
				const size = s.size * 11 * (1 - cool * 0.5);
				ctx.drawImage(dot, s.x - size / 2, s.y - size / 2, size, size);
			}
			ctx.globalCompositeOperation = 'source-over';
			ctx.globalAlpha = 1;
		}
	};
};

/* ==========================================================================
   Tactical: its big word stays (src/app.css); here, corner brackets like a
   game's screen, dust drifting up, and a scan line passing down now and then.
   ========================================================================== */
const tactical: SceneMaker = (w, h) => {
	const r = rng(101);
	const dust = Array.from({ length: Math.round(clamp((w * h) / 30000, 24, 70)) }, () => ({ x: r() * w, y: r() * h, vy: 4 + r() * 10, size: 1 + Math.floor(r() * 2), a: 0.15 + r() * 0.35, red: r() < 0.12 }));
	return {
		still(ctx) {
			const m = 22, len = 26;
			ctx.strokeStyle = 'rgb(236 232 225 / 26%)';
			ctx.lineWidth = 2;
			for (const [x, y, dx, dy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]]) {
				ctx.beginPath();
				ctx.moveTo(x, y + dy * len);
				ctx.lineTo(x, y);
				ctx.lineTo(x + dx * len, y);
				ctx.stroke();
			}
			ctx.fillStyle = 'rgb(255 70 85 / 55%)';
			ctx.fillRect(w - m - 6, m + 34, 4, 4);
		},
		frame(ctx, t, dt) {
			for (const d of dust) {
				d.y -= d.vy * dt;
				if (d.y < -4) {
					d.y = h + 4;
					d.x = r() * w;
				}
				ctx.fillStyle = d.red ? `rgb(255 70 85 / ${d.a})` : `rgb(111 227 198 / ${d.a})`;
				ctx.fillRect(d.x, d.y, d.size, d.size);
			}
			const period = 11;
			const p = (t % period) / 3;
			if (p < 1) {
				const y = p * h;
				const g = ctx.createLinearGradient(0, y - 90, 0, y);
				g.addColorStop(0, 'rgb(111 227 198 / 0%)');
				g.addColorStop(1, 'rgb(111 227 198 / 7%)');
				ctx.fillStyle = g;
				ctx.fillRect(0, y - 90, w, 90);
				ctx.fillStyle = 'rgb(111 227 198 / 22%)';
				ctx.fillRect(0, y, w, 1);
			}
		}
	};
};

/* ==========================================================================
   Clown: under the big top at night. A round carnival sign hangs high on the
   right, its bulbs chasing each other, with a grinning clown leaning out of it.
   Its eyes follow the mouse, it blinks and winks, and its nose glows. The red
   and cream cloth of the tent fans out from behind the sign; two spotlights
   wander over it, paper confetti flutters down, balloons sway in the corner.

   `still` holds the tent, the strings of lights and the sign. The head and the
   balloons are drawn once into pictures that `frame` moves.
   ========================================================================== */
const clown: SceneMaker = (w, h) => {
	type P = [number, number];
	/** How big things are drawn: 1 on a 1600 × 900 window. */
	const u = clamp(Math.sqrt(w * h) / 1200, 0.5, 1.8);
	const res = Math.min(window.devicePixelRatio || 1, 1.5);

	const RED = '#d3202f', RED_DEEP = '#7d0d1c', CREAM = '#f7e3bd', GOLD = '#ffc53d', TEAL = '#17a7a5', INK = '#1c0508';

	/* ---- Where the sign hangs, and how big it is: high up, so posters and their names come under it ---- */
	const SIGN = Math.min(h * 0.185, w * 0.25);
	const sx = Math.min(w * 0.735, w - SIGN * 1.22), sy = SIGN * 1.22;
	/** The clown's head: 1 in its own drawing is this many pixels. */
	const HEAD = SIGN * 0.62;

	/* ---- The tent's cloth ---- */
	/** Panels of cloth fanning out from behind the sign to past the edges. */
	function tent(ctx: CanvasRenderingContext2D) {
		const panels = 32;
		const cloth = ctx.createConicGradient(0.05, sx, sy);
		for (let i = 0; i < panels; i++) {
			// Dark in the seams and lit on the belly, so it reads as cloth and not as a flat sunburst.
			const [edge, body, shine] = i % 2 ? ['#6b0716', '#b0182a', '#d42a3b'] : ['#a4744a', '#e6c492', '#fbe6bf'];
			for (const [at, color] of [[0, edge], [0.1, body], [0.38, shine], [0.72, body], [0.94, edge], [0.9999, edge]] as [number, string][]) cloth.addColorStop((i + at) / panels, color);
		}
		ctx.fillStyle = cloth;
		ctx.fillRect(0, 0, w, h);
		// Night inside the tent: warm light by the sign, and deep red dark by the time it reaches the floor.
		ctx.globalCompositeOperation = 'multiply';
		const dark = ctx.createRadialGradient(sx, sy, SIGN * 0.9, sx, sy, Math.hypot(w, h) * 0.86);
		dark.addColorStop(0, '#d98a66');
		dark.addColorStop(0.16, '#a04c40');
		dark.addColorStop(0.42, '#5c2024');
		dark.addColorStop(0.72, '#3a1016');
		dark.addColorStop(1, '#26090f');
		ctx.fillStyle = dark;
		ctx.fillRect(0, 0, w, h);
		ctx.globalCompositeOperation = 'source-over';
	}

	/** A string of lights between two points, hanging in the middle. Gives back where its bulbs are. */
	function swag(ctx: CanvasRenderingContext2D, from: P, to: P, sag: number): P[] {
		const mid: P = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + sag * 2];
		ctx.strokeStyle = 'rgb(12 2 4 / 90%)';
		ctx.lineWidth = 2.4 * u;
		ctx.beginPath();
		ctx.moveTo(...from);
		ctx.quadraticCurveTo(...mid, ...to);
		ctx.stroke();
		const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
		const n = Math.max(3, Math.round(long / (54 * u)));
		return Array.from({ length: n - 1 }, (_, i): P => {
			const t = (i + 1) / n, k = 1 - t;
			return [k * k * from[0] + 2 * k * t * mid[0] + t * t * to[0], k * k * from[1] + 2 * k * t * mid[1] + t * t * to[1] + 7 * u];
		});
	}

	/* ---- The sign ---- */
	const RIM = SIGN * 0.13;
	const bulbCount = 28;
	const ring: P[] = Array.from({ length: bulbCount }, (_, i) => {
		const a = (i / bulbCount) * TAU - Math.PI / 2;
		return [sx + Math.cos(a) * (SIGN + RIM / 2), sy + Math.sin(a) * (SIGN + RIM / 2)];
	});
	function sign(ctx: CanvasRenderingContext2D) {
		// Its light on the cloth.
		const glow = ctx.createRadialGradient(sx, sy, SIGN, sx, sy, SIGN * 3.1);
		for (let i = 0; i <= 12; i++) glow.addColorStop(i / 12, `rgb(255 150 60 / ${0.5 * Math.pow(1 - i / 12, 2.4)})`);
		ctx.fillStyle = glow;
		ctx.fillRect(0, 0, w, h);
		ctx.save();
		ctx.shadowColor = 'rgb(0 0 0 / 70%)';
		ctx.shadowBlur = 34 * u;
		ctx.shadowOffsetY = 12 * u;
		const rim = ctx.createLinearGradient(sx - SIGN, sy - SIGN, sx + SIGN, sy + SIGN);
		rim.addColorStop(0, '#e8323f');
		rim.addColorStop(0.5, '#a51222');
		rim.addColorStop(1, '#5e0814');
		ctx.fillStyle = rim;
		ctx.beginPath();
		ctx.arc(sx, sy, SIGN + RIM, 0, TAU);
		ctx.fill();
		ctx.restore();
		// Inside: near black, with gold rays, so the white face stands out.
		ctx.save();
		ctx.beginPath();
		ctx.arc(sx, sy, SIGN, 0, TAU);
		ctx.clip();
		ctx.fillStyle = '#2a060d';
		ctx.fillRect(sx - SIGN, sy - SIGN, SIGN * 2, SIGN * 2);
		const rays = 24;
		for (let i = 0; i < rays; i++) {
			const a = ((i - 0.25) / rays) * TAU, b = ((i + 0.25) / rays) * TAU;
			ctx.fillStyle = '#e9a32c';
			ctx.beginPath();
			ctx.moveTo(sx, sy);
			ctx.lineTo(sx + Math.cos(a) * SIGN * 1.1, sy + Math.sin(a) * SIGN * 1.1);
			ctx.lineTo(sx + Math.cos(b) * SIGN * 1.1, sy + Math.sin(b) * SIGN * 1.1);
			ctx.closePath();
			ctx.fill();
		}
		const depth = ctx.createRadialGradient(sx, sy, SIGN * 0.35, sx, sy, SIGN);
		depth.addColorStop(0, 'rgb(30 4 8 / 0%)');
		depth.addColorStop(0.8, 'rgb(30 4 8 / 25%)');
		depth.addColorStop(1, 'rgb(30 4 8 / 75%)');
		ctx.fillStyle = depth;
		ctx.fillRect(sx - SIGN, sy - SIGN, SIGN * 2, SIGN * 2);
		ctx.restore();
		for (const [r, width] of [[SIGN + RIM, 3.2], [SIGN, 3.6]]) {
			ctx.strokeStyle = GOLD;
			ctx.lineWidth = width * u;
			ctx.beginPath();
			ctx.arc(sx, sy, r, 0, TAU);
			ctx.stroke();
		}
	}

	/* ---- The clown. Drawn in its own units: 1 is about half its face's height, 0,0 between eyes and nose ---- */
	const FACE = new Path2D('M0 -1.04C.5 -1.04 .8 -.7 .8 -.22C.8 .08 .78 .3 .66 .54C.5 .86 .26 1.04 0 1.04C-.26 1.04 -.5 .86 -.66 .54C-.78 .3 -.8 .08 -.8 -.22C-.8 -.7 -.5 -1.04 0 -1.04Z');
	/** The painted mouth, corners curling up into the cheeks. */
	const LIPS = new Path2D('M-.7 .14C-.62 .2 -.52 .3 -.4 .36C-.27 .42 -.13 .37 0 .4C.13 .37 .27 .42 .4 .36C.52 .3 .62 .2 .7 .14C.72 .5 .44 .88 0 .88C-.44 .88 -.72 .5 -.7 .14Z');
	const MOUTH = new Path2D('M-.56 .34C-.4 .5 -.2 .51 0 .51C.2 .51 .4 .5 .56 .34C.52 .58 .32 .78 0 .78C-.32 .78 -.52 .58 -.56 .34Z');
	const DIAMOND = new Path2D('M0 -.5C.05 -.3 .1 -.14 .19 0C.1 .14 .05 .28 0 .46C-.05 .28 -.1 .14 -.19 0C-.1 -.14 -.05 -.3 0 -.5Z');
	const EYES: P[] = [[-0.33, -0.2], [0.33, -0.2]];

	const HEAD_BOX = 2.1;
	function drawHead() {
		const size = HEAD * HEAD_BOX * 2 * res;
		const c = canvas(size, size);
		const g = c.getContext('2d')!;
		g.translate(size / 2, size / 2);
		g.scale(HEAD * res, HEAD * res);
		g.lineJoin = 'round';
		g.lineCap = 'round';

		// The ruff: two rows of pleats fanned out under the chin.
		const ruff = (cy: number, rx: number, ry: number, n: number, light: string, shade: string, trim: string) => {
			for (let i = 0; i < n; i++) {
				const a0 = Math.PI * (1.08 - (i / n) * 1.16), a1 = Math.PI * (1.08 - ((i + 1) / n) * 1.16);
				const at = (a: number, k: number): P => [Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k];
				const am = (a0 + a1) / 2;
				const p0 = at(a0, 1), p1 = at(a1, 1), pm = at(am, 1.17);
				const pleat = g.createLinearGradient(...p0, ...p1);
				pleat.addColorStop(0, shade);
				pleat.addColorStop(0.45, light);
				pleat.addColorStop(1, shade);
				g.fillStyle = pleat;
				g.beginPath();
				g.moveTo(0, cy - 0.1);
				g.lineTo(...p0);
				g.quadraticCurveTo(...pm, ...p1);
				g.closePath();
				g.fill();
				g.strokeStyle = trim;
				g.lineWidth = 0.045;
				g.beginPath();
				g.moveTo(...p0);
				g.quadraticCurveTo(...pm, ...p1);
				g.stroke();
			}
		};
		ruff(0.86, 1.3, 0.62, 13, '#e8323f', '#7d0d1c', GOLD);
		ruff(0.8, 1.02, 0.44, 11, '#fff3da', '#b98f69', RED);

		// Curls on both sides, darker ones behind.
		const r = rng(77);
		for (const side of [-1, 1]) {
			const curls: { x: number; y: number; s: number }[] = [];
			for (let i = 0; i < 15; i++) {
				const a = -1.15 + (i / 14) * 2.15;
				const d = 0.3 + (i % 3) * 0.16 + r() * 0.05;
				curls.push({ x: side * (0.66 + Math.cos(a) * d), y: -0.22 + Math.sin(a) * (0.42 + d * 0.35), s: 0.2 + r() * 0.07 });
			}
			curls.sort((p, q) => Math.abs(q.x) - Math.abs(p.x));
			g.fillStyle = '#063f45';
			for (const { x, y, s } of curls) {
				g.beginPath();
				g.arc(x, y, s + 0.035, 0, TAU);
				g.fill();
			}
			for (const { x, y, s } of curls) {
				const curl = g.createRadialGradient(x - s * 0.35, y - s * 0.45, s * 0.05, x, y, s);
				curl.addColorStop(0, '#5fe6d6');
				curl.addColorStop(0.45, TEAL);
				curl.addColorStop(1, '#0a5f68');
				g.fillStyle = curl;
				g.beginPath();
				g.arc(x, y, s, 0, TAU);
				g.fill();
				// The turn of the curl.
				g.strokeStyle = 'rgb(4 58 66 / 75%)';
				g.lineWidth = 0.022;
				g.beginPath();
				g.arc(x + side * s * 0.1, y + s * 0.08, s * 0.5, side > 0 ? 0.4 : 2.6, side > 0 ? 4.4 : 6.7);
				g.stroke();
			}
		}

		// The painted face, lit from the upper left.
		const skin = g.createRadialGradient(-0.28, -0.5, 0.1, 0, 0, 1.25);
		skin.addColorStop(0, '#fffaf0');
		skin.addColorStop(0.55, '#f8e6cd');
		skin.addColorStop(1, '#c98f74');
		g.fillStyle = skin;
		g.fill(FACE);
		g.save();
		g.clip(FACE);
		// Its shaded side, with a hard edge like on a printed poster.
		g.fillStyle = 'rgb(120 32 44 / 30%)';
		g.fill(new Path2D('M.34 -1.1C.62 -.7 .6 -.3 .52 -.02C.66 .2 .62 .62 .3 1.1L1 1.1L1 -1.1Z'));
		// Cheeks.
		for (const side of [-1, 1]) {
			const cheek = g.createRadialGradient(side * 0.55, 0.12, 0, side * 0.55, 0.12, 0.26);
			cheek.addColorStop(0, 'rgb(238 74 84 / 60%)');
			cheek.addColorStop(1, 'rgb(238 74 84 / 0%)');
			g.fillStyle = cheek;
			g.fillRect(-1, -1, 2, 2);
		}
		g.restore();
		g.strokeStyle = INK;
		g.lineWidth = 0.03;
		g.stroke(FACE);

		// Diamonds painted over the eyes, and thin arched brows.
		for (const [x, y] of EYES) {
			g.save();
			g.translate(x, y);
			g.fillStyle = RED;
			g.fill(DIAMOND);
			g.restore();
			g.strokeStyle = INK;
			g.lineWidth = 0.055;
			g.beginPath();
			const s = Math.sign(x);
			g.moveTo(x - s * 0.17, y - 0.38);
			g.quadraticCurveTo(x + s * 0.02, y - 0.66, x + s * 0.24, y - 0.36);
			g.stroke();
		}

		// The grin.
		const lips = g.createLinearGradient(0, 0.1, 0, 0.9);
		lips.addColorStop(0, '#f0303f');
		lips.addColorStop(1, '#9c0f20');
		g.fillStyle = lips;
		g.fill(LIPS);
		g.lineWidth = 0.022;
		g.strokeStyle = INK;
		g.stroke(LIPS);
		g.fillStyle = INK;
		g.fill(MOUTH);
		g.save();
		g.clip(MOUTH);
		g.fillStyle = '#fff6df';
		g.fill(new Path2D('M-.6 .3C-.4 .5 -.2 .51 0 .51C.2 .51 .4 .5 .6 .3L.56 .5C.36 .66 .18 .67 0 .67C-.18 .67 -.36 .66 -.56 .5Z'));
		g.strokeStyle = 'rgb(28 5 8 / 85%)';
		g.lineWidth = 0.016;
		for (let i = -4; i <= 4; i++) {
			g.beginPath();
			g.moveTo(i * 0.105, 0.36);
			g.lineTo(i * 0.098, 0.74);
			g.stroke();
		}
		g.restore();
		// Where the smile folds into the cheeks.
		g.strokeStyle = INK;
		g.lineWidth = 0.035;
		for (const s of [-1, 1]) {
			g.beginPath();
			g.moveTo(s * 0.63, 0.2);
			g.quadraticCurveTo(s * 0.73, 0.12, s * 0.72, 0.02);
			g.stroke();
		}

		// A small hat, worn at an angle.
		g.save();
		g.translate(0.24, -0.98);
		g.rotate(0.24);
		const felt = g.createLinearGradient(-0.3, 0, 0.32, 0);
		felt.addColorStop(0, '#5a3440');
		felt.addColorStop(0.35, '#2b1019');
		felt.addColorStop(1, '#12040a');
		g.fillStyle = felt;
		g.strokeStyle = INK;
		g.lineWidth = 0.025;
		const crown = new Path2D('M-.29 0L-.34 -.56C-.2 -.63 .2 -.63 .34 -.56L.29 0Z');
		g.fill(crown);
		g.stroke(crown);
		g.fillStyle = GOLD;
		g.fill(new Path2D('M-.29 -.01L-.305 -.17C-.15 -.12 .15 -.12 .305 -.17L.29 -.01C.15 .04 -.15 .04 -.29 -.01Z'));
		g.fillStyle = felt;
		g.beginPath();
		g.ellipse(0, 0.02, 0.5, 0.1, 0, 0, TAU);
		g.fill();
		g.stroke();
		g.fillStyle = GOLD;
		g.save();
		g.beginPath();
		g.rect(-0.6, -0.4, 1.2, 0.38);
		g.clip();
		g.fill(new Path2D('M-.29 0L-.305 -.17C-.15 -.11 .15 -.11 .305 -.17L.29 0C.15 .06 -.15 .06 -.29 0Z'));
		g.restore();
		g.restore();
		return c;
	}
	const head = drawHead();

	/** Eyes, lids and nose: what moves in the face. `look`: where it looks, −1 to 1. `shut`: each lid, 0 open to 1. */
	function face(g: CanvasRenderingContext2D, look: P, shut: P, glow: number) {
		EYES.forEach(([x, y], i) => {
			const eye = new Path2D();
			eye.ellipse(x, y, 0.15, 0.165, 0, 0, TAU);
			g.fillStyle = '#fffdf4';
			g.fill(eye);
			g.save();
			g.clip(eye);
			const px = x + look[0] * 0.065, py = y + look[1] * 0.06 + 0.015;
			g.fillStyle = '#0f7f86';
			g.beginPath();
			g.arc(px, py, 0.088, 0, TAU);
			g.fill();
			g.fillStyle = INK;
			g.beginPath();
			g.arc(px, py, 0.052, 0, TAU);
			g.fill();
			g.fillStyle = '#fff';
			g.beginPath();
			g.arc(px - 0.03, py - 0.035, 0.022, 0, TAU);
			g.fill();
			// The lids: the upper one always a little down on the outside, which makes the look sly. They meet below the middle.
			const s = Math.sign(x), open = 1 - shut[i];
			const upper = y + 0.07 - open * 0.17, lower = y + 0.09 + open * 0.13, tilt = s * 0.035 * open, bow = 0.07 * shut[i];
			g.fillStyle = '#b3182a';
			g.beginPath();
			g.moveTo(x - 0.2, y - 0.2);
			g.lineTo(x + 0.2, y - 0.2);
			g.lineTo(x + 0.2, upper - tilt);
			g.quadraticCurveTo(x, upper + bow, x - 0.2, upper + tilt);
			g.fill();
			g.beginPath();
			g.moveTo(x - 0.2, y + 0.2);
			g.lineTo(x + 0.2, y + 0.2);
			g.lineTo(x + 0.2, lower - 0.03);
			g.quadraticCurveTo(x, lower + bow - 0.01, x - 0.2, lower - 0.03);
			g.fill();
			g.strokeStyle = INK;
			g.lineWidth = 0.038;
			g.beginPath();
			g.moveTo(x + 0.2, upper - tilt);
			g.quadraticCurveTo(x, upper + bow, x - 0.2, upper + tilt);
			g.stroke();
			g.restore();
			g.strokeStyle = INK;
			g.lineWidth = 0.03;
			g.stroke(eye);
		});
		// The nose, a lamp of its own.
		g.save();
		g.globalCompositeOperation = 'lighter';
		g.globalAlpha = 0.35 + glow * 0.45;
		g.drawImage(noseGlow, -0.62, 0.1 - 0.62, 1.24, 1.24);
		g.restore();
		const nose = g.createRadialGradient(-0.07, 0.02, 0.01, 0, 0.1, 0.21);
		nose.addColorStop(0, '#ffd9cf');
		nose.addColorStop(0.22, '#ff5a50');
		nose.addColorStop(0.7, '#e3142b');
		nose.addColorStop(1, '#8a0718');
		g.fillStyle = nose;
		g.strokeStyle = INK;
		g.lineWidth = 0.022;
		g.beginPath();
		g.arc(0, 0.1, 0.2, 0, TAU);
		g.fill();
		g.stroke();
	}
	const noseGlow = glowSprite(256, [[0, 'rgb(255 60 50 / 90%)'], [0.35, 'rgb(255 40 40 / 40%)'], [1, 'rgb(255 30 30 / 0%)']]);

	/* ---- Bulbs: dark glass drawn once, the light stamped over it ---- */
	const lit = glowSprite(96, [[0, '#fffbe8'], [0.14, '#ffeaa6'], [0.2, 'rgb(255 196 84 / 62%)'], [0.5, 'rgb(255 150 50 / 18%)'], [1, 'rgb(255 130 40 / 0%)']]);
	const strings: P[][] = [];
	const lamp = (ctx: CanvasRenderingContext2D, x: number, y: number, s: number) => {
		ctx.fillStyle = '#b87a2c';
		ctx.beginPath();
		ctx.arc(x, y, s, 0, TAU);
		ctx.fill();
	};

	/* ---- Balloons in the bottom left corner ---- */
	const r = rng(5);
	const BALLOON_COLORS = [['#ff9d94', '#e0243a', '#7d0a1c'], ['#ffe9a6', '#f5b01f', '#9a5a08'], ['#92f0e3', '#17a7a5', '#075158'], ['#fffaf0', '#f2dcb8', '#a07850']];
	const balloonPictures = BALLOON_COLORS.map(([light, body, deep]) => {
		const s = 150;
		const c = canvas(s, s * 1.3);
		const g = c.getContext('2d')!;
		g.translate(s / 2, s * 0.56);
		const fill = g.createRadialGradient(-s * 0.14, -s * 0.2, s * 0.02, 0, 0, s * 0.56);
		fill.addColorStop(0, light);
		fill.addColorStop(0.34, body);
		fill.addColorStop(1, deep);
		g.fillStyle = fill;
		g.beginPath();
		g.moveTo(0, s * 0.56);
		g.bezierCurveTo(-s * 0.2, s * 0.5, -s * 0.44, s * 0.2, -s * 0.44, -s * 0.08);
		g.bezierCurveTo(-s * 0.44, -s * 0.36, -s * 0.24, -s * 0.52, 0, -s * 0.52);
		g.bezierCurveTo(s * 0.24, -s * 0.52, s * 0.44, -s * 0.36, s * 0.44, -s * 0.08);
		g.bezierCurveTo(s * 0.44, s * 0.2, s * 0.2, s * 0.5, 0, s * 0.56);
		g.fill();
		g.fillStyle = deep;
		g.beginPath();
		g.moveTo(0, s * 0.54);
		g.lineTo(-s * 0.055, s * 0.63);
		g.lineTo(s * 0.055, s * 0.63);
		g.closePath();
		g.fill();
		g.strokeStyle = 'rgb(255 255 255 / 75%)';
		g.lineWidth = s * 0.035;
		g.lineCap = 'round';
		g.beginPath();
		g.arc(0, -s * 0.08, s * 0.33, Math.PI * 1.08, Math.PI * 1.36);
		g.stroke();
		return c;
	});
	const knot: P = [w * 0.235, h * 1.06];
	const balloons = [[-0.62, 1.2, 0, 1], [0.62, 1.28, 1, 0.96], [-0.18, 1.62, 2, 0.98], [0.3, 1.8, 0, 1.04], [-0.42, 0.86, 3, 0.9], [0.24, 1.02, 0, 1.1]].map(([dx, up, color, size]) => ({
		x: dx * 155 * u, y: -up * 190 * u, picture: balloonPictures[color], size: 128 * u * size, phase: r() * TAU
	}));

	/* ---- Confetti: strips of paper that turn over as they fall ---- */
	const PAPER: P[] | string[][] = [['#ef2f42', '#8e1020'], ['#ffc53d', '#b27312'], ['#25c4bd', '#0c6a6c'], ['#fff0d2', '#c39c70']];
	const count = Math.round(clamp(((w * h) / 1e6) * 46, 24, 100));
	const papers = Array.from({ length: count }, (_, i) => {
		const z = i < count * 0.06 ? 2 + r() * 0.6 : 0.5 + r() * 0.8;
		return {
			x: r() * w * 1.1 - w * 0.05, z, colors: PAPER[i % PAPER.length] as string[], ribbon: r() < 0.22,
			life: (h + 120) / (38 * u * (0.5 + z * 0.5)), at: r(), phase: r() * TAU, turn: r() * TAU, quick: 0.7 + r() * 0.9
		};
	}).sort((a, b) => a.z - b.z);

	/* ---- Spotlights: a soft-edged beam drawn once ---- */
	const beam = (() => {
		const c = canvas(256, 512);
		const g = c.getContext('2d')!;
		const pixels = g.createImageData(256, 512);
		for (let y = 0; y < 512; y++) {
			const half = 6 + (y / 512) * 116;
			for (let x = 0; x < 256; x++) {
				const off = Math.abs(x - 128) / half;
				const across = off >= 1 ? 0 : Math.pow(Math.cos((off * Math.PI) / 2), 1.4);
				const i = (y * 256 + x) * 4;
				pixels.data[i] = 255;
				pixels.data[i + 1] = 226;
				pixels.data[i + 2] = 176;
				pixels.data[i + 3] = 255 * across * 0.34 * Math.pow(1 - y / 512, 0.9);
			}
		}
		g.putImageData(pixels, 0, 0);
		return c;
	})();
	const beams = [{ x: w * 0.1, a: -0.42, swing: 0.2, speed: 0.21, p: 0 }, { x: w * 0.5, a: 0.12, swing: 0.3, speed: 0.17, p: 2 }];

	const look: P = [0, 0];
	return {
		still(ctx) {
			tent(ctx);
			strings.length = 0;
			strings.push(swag(ctx, [sx - SIGN * 0.98, sy - SIGN * 0.52], [-20, h * 0.05], h * 0.1));
			strings.push(swag(ctx, [sx + SIGN * 0.98, sy - SIGN * 0.52], [w + 20, h * 0.02], h * 0.05));
			sign(ctx);
			for (const [x, y] of ring) lamp(ctx, x, y, RIM * 0.3);
			for (const line of strings) for (const [x, y] of line) lamp(ctx, x, y, 4.6 * u);
		},
		frame(ctx, t, dt) {
			ctx.save();
			ctx.globalCompositeOperation = 'lighter';
			for (const b of beams) {
				ctx.save();
				ctx.translate(b.x, -h * 0.08);
				ctx.rotate(b.a + Math.sin(t * b.speed + b.p) * b.swing);
				ctx.drawImage(beam, -h * 0.36, 0, h * 0.72, h * 1.35);
				ctx.restore();
			}
			// The sign's bulbs chase each other round; the strings only flicker a little.
			const put = (x: number, y: number, s: number, strength: number) => {
				ctx.globalAlpha = strength;
				ctx.drawImage(lit, x - s, y - s, s * 2, s * 2);
			};
			ring.forEach(([x, y], i) => {
				const wave = (((i / 4 - t * 1.1) % 1) + 1) % 1;
				put(x, y, RIM * 1.75, 0.3 + 0.7 * Math.pow(1 - wave, 1.6));
			});
			strings.forEach((line, k) => line.forEach(([x, y], i) => put(x, y, 27 * u, 0.72 + 0.28 * Math.sin(t * 1.3 + i * 1.7 + k))));
			ctx.restore();

			for (const p of papers) {
				const age = ((t / p.life + p.at) % 1) * p.life;
				const y = -50 + age * 38 * u * (0.5 + p.z * 0.5);
				const x = p.x + Math.sin(age * 1.1 * p.quick + p.phase) * 26 * u * p.z;
				const flip = Math.cos(age * 3.2 * p.quick + p.phase);
				const wide = (p.ribbon ? 5 : 9) * u * p.z, tall = (p.ribbon ? 24 : 13) * u * p.z;
				ctx.save();
				ctx.translate(x, y);
				ctx.rotate(p.turn + Math.sin(age * 0.8 + p.phase) * 0.9);
				ctx.scale(1, 0.12 + 0.88 * Math.abs(flip));
				ctx.globalAlpha = p.z > 1.5 ? 0.55 : 0.92;
				// Its back is darker than its front.
				ctx.fillStyle = p.colors[flip > 0 ? 0 : 1];
				ctx.fillRect(-wide / 2, -tall / 2, wide, tall);
				ctx.restore();
			}

			// The clown looks at the mouse; with none about, it looks around the tent.
			const mouse = pointer.at && performance.now() - pointer.at < 6000;
			const to: P = mouse
				? [clamp((pointer.x - sx) / (w * 0.35), -1, 1), clamp((pointer.y - sy) / (h * 0.45), -1, 1)]
				: [Math.sin(t * 0.37) * 0.9 + Math.sin(t * 0.9) * 0.1, 0.35 + Math.sin(t * 0.29 + 1) * 0.5];
			const step = Math.min(1, dt * 6);
			look[0] += (to[0] - look[0]) * step;
			look[1] += (to[1] - look[1]) * step;
			// A blink every few seconds, and every third one is a wink.
			const beat = t % 4.6, turn = Math.floor(t / 4.6) % 3;
			const closing = (long: number) => (beat < long ? Math.sin((beat / long) * Math.PI) : 0);
			const shut: P = turn === 2 ? [0, Math.min(1, closing(0.6) * 1.5)] : [closing(0.22), closing(0.22)];
			ctx.save();
			ctx.translate(sx + look[0] * 4 * u, sy + SIGN * 0.1 + Math.sin(t * 1.1) * 3 * u);
			ctx.rotate(-0.05 + Math.sin(t * 0.55) * 0.055);
			ctx.scale(HEAD, HEAD);
			ctx.drawImage(head, -HEAD_BOX, -HEAD_BOX, HEAD_BOX * 2, HEAD_BOX * 2);
			face(ctx, look, shut, 0.5 + 0.5 * Math.sin(t * 1.8));
			ctx.restore();

			// Balloons, each on its own string, pulling at the same knot.
			for (const b of balloons) {
				const bx = knot[0] + b.x + Math.sin(t * 0.6 + b.phase) * 9 * u, by = knot[1] + b.y + Math.sin(t * 0.8 + b.phase * 2) * 5 * u;
				ctx.strokeStyle = 'rgb(247 227 189 / 45%)';
				ctx.lineWidth = 1.3 * u;
				ctx.beginPath();
				ctx.moveTo(bx, by + b.size * 0.6);
				ctx.quadraticCurveTo(bx, (by + knot[1]) / 2 + 30 * u, ...knot);
				ctx.stroke();
			}
			for (const b of balloons) {
				const bx = knot[0] + b.x + Math.sin(t * 0.6 + b.phase) * 9 * u, by = knot[1] + b.y + Math.sin(t * 0.8 + b.phase * 2) * 5 * u;
				ctx.save();
				ctx.translate(bx, by);
				ctx.rotate(b.x / (900 * u) + Math.sin(t * 0.6 + b.phase) * 0.05);
				ctx.drawImage(b.picture, -b.size / 2, -b.size * 0.56, b.size, b.size * 1.3);
				ctx.restore();
			}
		}
	};
};

/* ==========================================================================
   Games (owner, 2026-12-11: "the same way you added moving backgrounds you
   could add moving backgrounds to the games"). Each in its game's colors from
   the Games page cards, see-through so light and dark themes both work.
   Right-click the page to stop them (src/routes/+layout.svelte).
   ========================================================================== */

/** Soft bands of color drifting across, like an aurora. */
function auroraBands(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, bands: { color: string; y: number; amp: number; speed: number; thick: number; phase: number }[]) {
	for (const b of bands) {
		const grad = ctx.createLinearGradient(0, 0, w, 0);
		grad.addColorStop(0, `rgb(${b.color} / 0%)`);
		grad.addColorStop(0.5, `rgb(${b.color} / 22%)`);
		grad.addColorStop(1, `rgb(${b.color} / 0%)`);
		ctx.fillStyle = grad;
		ctx.beginPath();
		const top = (x: number) => h * b.y + Math.sin(x / w * TAU * 1.3 + t * b.speed + b.phase) * h * b.amp + Math.sin(x / w * TAU * 3.1 - t * b.speed * 0.7) * h * b.amp * 0.35;
		ctx.moveTo(0, top(0));
		for (let x = 0; x <= w; x += 16) ctx.lineTo(x, top(x));
		for (let x = w; x >= 0; x -= 16) ctx.lineTo(x, top(x) + h * b.thick);
		ctx.closePath();
		ctx.fill();
	}
}

/** The Games page: the three games' colors flowing together. */
const gamesHub: SceneMaker = (w, h) => {
	const r = rng(131);
	const bands = [
		{ color: '63 184 230', y: 0.55, amp: 0.06, speed: 0.25, thick: 0.16, phase: r() * TAU },
		{ color: '255 122 217', y: 0.66, amp: 0.05, speed: 0.19, thick: 0.14, phase: r() * TAU },
		{ color: '255 181 71', y: 0.76, amp: 0.045, speed: 0.31, thick: 0.13, phase: r() * TAU }
	];
	const glow = glowSprite(128, [[0, 'rgb(255 255 255 / 60%)'], [1, 'rgb(255 255 255 / 0%)']]);
	const motes = Array.from({ length: 40 }, () => ({ x: r() * w, y: r() * h, vy: 6 + r() * 14, s: 6 + r() * 14, p: r() * TAU }));
	return {
		still() {},
		frame(ctx, t, dt) {
			auroraBands(ctx, w, h, t, bands);
			for (const m of motes) {
				m.y -= m.vy * dt;
				if (m.y < -20) m.y = h + 20;
				ctx.globalAlpha = 0.25 + 0.2 * Math.sin(t + m.p);
				ctx.drawImage(glow, m.x - m.s / 2, m.y - m.s / 2, m.s, m.s);
			}
			ctx.globalAlpha = 1;
		}
	};
};

/** "#b581ff" as [181, 129, 255]; null for anything else. */
function hexToRgb(hex: string): number[] | null {
	const digits = /^\s*#([0-9a-f]{6})\s*$/i.exec(hex)?.[1];
	return digits ? [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) : null;
}

/** Catasong: a soft equalizer along the bottom and sound waves flowing across, in the picked genre's two colors. */
const gameCatasong: SceneMaker = (w, h) => {
	const r = rng(137);
	// The page carries the genre's colors (--genre-hot and --genre-deep, src/routes/catasong/+page.svelte).
	// Looked at twice a second; a new genre's colors fade in. `now` is what's drawn, `next` where it's heading.
	const now = { hot: [63, 184, 230], deep: [138, 107, 255] };
	const next = { hot: now.hot, deep: now.deep };
	let looked = -1;
	const follow = (t: number, dt: number) => {
		const first = looked < 0;
		if (first || t - looked > 0.5) {
			looked = t;
			const style = document.querySelector<HTMLElement>('.arcade-game.airwaves')?.style;
			next.hot = hexToRgb(style?.getPropertyValue('--genre-hot') ?? '') ?? next.hot;
			next.deep = hexToRgb(style?.getPropertyValue('--genre-deep') ?? '') ?? next.deep;
		}
		const step = first ? 1 : Math.min(1, dt * 5);
		now.hot = now.hot.map((v, i) => v + (next.hot[i] - v) * step);
		now.deep = now.deep.map((v, i) => v + (next.deep[i] - v) * step);
	};
	const rgb = (color: number[], strength: number) => `rgb(${color.map(Math.round).join(' ')} / ${strength}%)`;
	const barCount = Math.max(24, Math.round(w / 34));
	const bars = Array.from({ length: barCount }, () => ({ p1: r() * TAU, p2: r() * TAU, f1: 0.8 + r() * 1.6, f2: 2 + r() * 3 }));
	const waves = [0, 1, 2].map((i) => ({ y: 0.62 + i * 0.06, amp: 0.035 + r() * 0.03, speed: 0.6 + r() * 0.6, phase: r() * TAU, deep: i === 1 }));
	return {
		still() {},
		frame(ctx, t, dt) {
			follow(t, dt);
			const floor = ctx.createLinearGradient(0, h * 0.4, 0, h);
			floor.addColorStop(0, rgb(now.hot, 0));
			floor.addColorStop(1, rgb(now.deep, 16));
			ctx.fillStyle = floor;
			ctx.fillRect(0, h * 0.4, w, h * 0.6);
			// Sound waves.
			ctx.lineWidth = 2;
			for (const wv of waves) {
				ctx.strokeStyle = rgb(wv.deep ? now.deep : now.hot, 35);
				ctx.beginPath();
				for (let x = 0; x <= w; x += 8) {
					const y = h * wv.y + Math.sin(x / 90 + t * wv.speed + wv.phase) * h * wv.amp * Math.sin(x / w * Math.PI) + Math.sin(x / 31 - t * 2.1) * 4;
					x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
				}
				ctx.stroke();
			}
			// The equalizer: rounded bars rising and falling, from one color to the other.
			const gap = w / barCount;
			const bw = gap * 0.55;
			for (let i = 0; i < barCount; i++) {
				const b = bars[i];
				const level = 0.25 + 0.4 * (0.5 + 0.5 * Math.sin(t * b.f1 + b.p1)) + 0.35 * (0.5 + 0.5 * Math.sin(t * b.f2 + b.p2)) * (0.5 + 0.5 * Math.sin(t * 0.7 + i * 0.4));
				const bh = level * h * 0.2;
				const x = i * gap + (gap - bw) / 2;
				const g = ctx.createLinearGradient(0, h - bh, 0, h);
				g.addColorStop(0, rgb(now.hot, 50));
				g.addColorStop(1, rgb(now.deep, 20));
				ctx.fillStyle = g;
				ctx.beginPath();
				ctx.roundRect(x, h - bh - 6, bw, bh, [bw / 2, bw / 2, 0, 0]);
				ctx.fill();
			}
		}
	};
};

/** The anime song game: drifting pink and violet light, sparkles, and now and then speed lines. */
const gameAnisong: SceneMaker = (w, h) => {
	const r = rng(139);
	const bands = [
		{ color: '255 122 217', y: 0.2, amp: 0.07, speed: 0.22, thick: 0.18, phase: r() * TAU },
		{ color: '106 91 255', y: 0.68, amp: 0.06, speed: 0.18, thick: 0.2, phase: r() * TAU }
	];
	const sparkles = Array.from({ length: Math.round(clamp((w * h) / 30000, 20, 60)) }, () => ({ x: r() * w, y: r() * h, s: 3 + r() * 7, p: r() * TAU, f: 0.8 + r() * 1.6 }));
	let rush = { t: -10, angle: 0 };
	const star = (ctx: CanvasRenderingContext2D, x: number, y: number, s: number) => {
		ctx.beginPath();
		ctx.moveTo(x, y - s);
		ctx.quadraticCurveTo(x, y, x + s, y);
		ctx.quadraticCurveTo(x, y, x, y + s);
		ctx.quadraticCurveTo(x, y, x - s, y);
		ctx.quadraticCurveTo(x, y, x, y - s);
		ctx.fill();
	};
	return {
		still() {},
		frame(ctx, t) {
			auroraBands(ctx, w, h, t, bands);
			for (const s of sparkles) {
				const a = Math.max(0, Math.sin(t * s.f + s.p));
				if (a < 0.05) continue;
				ctx.fillStyle = `rgb(255 170 230 / ${a * 0.75})`;
				star(ctx, s.x, s.y, s.s * (0.6 + a * 0.6));
			}
			// Speed lines rushing across now and then, like a show's big moment.
			if (t - rush.t > 9 && Math.random() < 0.006) rush = { t, angle: -0.25 + Math.random() * 0.1 };
			const rt = t - rush.t;
			if (rt < 0.7) {
				const fade = rt < 0.15 ? rt / 0.15 : 1 - (rt - 0.15) / 0.55;
				ctx.save();
				ctx.translate(w / 2, h / 2);
				ctx.rotate(rush.angle);
				for (let i = 0; i < 26; i++) {
					const y = ((i * 97) % h) - h / 2;
					const len = w * (0.2 + ((i * 37) % 10) / 20);
					const x = -w * 0.8 + ((rt * 2600 + i * 211) % (w * 1.6));
					ctx.fillStyle = `rgb(255 255 255 / ${0.22 * fade})`;
					ctx.fillRect(x, y, len, 1.5);
				}
				ctx.restore();
			}
		}
	};
};

/** Freeze Frame: film strips drifting past, warm light leaks, grain. */
const gameFreeze: SceneMaker = (w, h) => {
	const r = rng(149);
	const leak = glowSprite(256, [[0, 'rgb(255 181 71 / 45%)'], [0.5, 'rgb(255 94 58 / 18%)'], [1, 'rgb(255 94 58 / 0%)']]);
	const leaks = [0, 1, 2].map(() => ({ x: r() * w, y: r() * h, s: Math.max(w, h) * (0.5 + r() * 0.4), vx: 8 + r() * 10, p: r() * TAU }));
	const frameH = clamp(h * 0.16, 90, 150);
	const strips = [
		{ y: h * 0.22, angle: -0.08, speed: 14 },
		{ y: h * 0.82, angle: 0.05, speed: -10 }
	];
	const strip = (ctx: CanvasRenderingContext2D, offset: number) => {
		const fw = frameH * 1.45;
		ctx.strokeStyle = 'rgb(255 181 71 / 28%)';
		ctx.fillStyle = 'rgb(255 181 71 / 22%)';
		ctx.lineWidth = 1.5;
		const total = w * 1.6;
		ctx.strokeRect(-total / 2, -frameH / 2 - 18, total, frameH + 36);
		for (let x = -total / 2 + (offset % (fw + 12)) - fw; x < total / 2; x += fw + 12) {
			ctx.strokeRect(x, -frameH / 2, fw, frameH);
			for (let k = 0; k < 6; k++) {
				const hx = x + (k + 0.3) * ((fw + 12) / 6);
				ctx.fillRect(hx, -frameH / 2 - 13, 7, 8);
				ctx.fillRect(hx, frameH / 2 + 5, 7, 8);
			}
		}
	};
	return {
		still() {},
		frame(ctx, t, dt) {
			for (const l of leaks) {
				l.x += l.vx * dt;
				if (l.x - l.s / 2 > w) l.x = -l.s / 2;
				ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 0.4 + l.p);
				ctx.drawImage(leak, l.x - l.s / 2, l.y - l.s / 2 + Math.sin(t * 0.2 + l.p) * 40, l.s, l.s);
			}
			ctx.globalAlpha = 1;
			for (const s of strips) {
				ctx.save();
				ctx.translate(w / 2, s.y);
				ctx.rotate(s.angle);
				strip(ctx, t * s.speed);
				ctx.restore();
			}
			// A flicker of grain.
			for (let i = 0; i < 60; i++) {
				ctx.fillStyle = `rgb(255 220 180 / ${Math.random() * 0.12})`;
				ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
			}
		}
	};
};

const SCENES: Record<string, SceneMaker> = { sakura, noir, synthwave, pixel, blueprint, ember, tactical, clown, 'game-hub': gamesHub, 'game-catasong': gameCatasong, 'game-anisong': gameAnisong, 'game-freeze': gameFreeze };
/** Matcha was renamed Blueprint before release (src/lib/themePacks.ts). */
const RENAMED: Record<string, string> = { matcha: 'blueprint' };

export const hasScene = (theme: string | null | undefined) => Boolean(theme && SCENES[RENAMED[theme] ?? theme]);

/**
 * Whether moving backgrounds (a theme's, a game's, your own video) stand still: only with Catalog's
 * own Less movement (Settings → Personalization → Text and shape). They used to follow the computer's
 * "Animation effects" switch too. Many people turn that off to make Windows feel faster, and on such
 * a computer every theme stood still with nothing to say why (a friend's, 2026-12-12). Somebody who
 * picks a moving background wants it to move; Personalization says so when that switch is off. The
 * rest of Catalog (menus sliding, cards fading) still follows the computer's switch (app.css).
 */
export const backgroundsStill = () => document.documentElement.dataset.motion === 'reduced';

/**
 * Runs a theme's scene on the two canvases until the returned function is called: redrawn when
 * the window changes size, paused while the page is hidden, slower while the window isn't in
 * front, and a single still frame with Less movement on (`backgroundsStill`).
 */
export function runScene(theme: string, still: HTMLCanvasElement, moving: HTMLCanvasElement): () => void {
	const maker = SCENES[RENAMED[theme] ?? theme];
	if (!maker) return () => {};
	const sctx = still.getContext('2d');
	const mctx = moving.getContext('2d');
	if (!sctx || !mctx) return () => {};
	let scene: SceneRun | null = null;
	let w = 0, h = 0, dpr = 1;
	let raf = 0;
	let last = 0;
	let elapsed = 0;
	let stopped = false;
	const root = document.documentElement;

	function build() {
		w = window.innerWidth;
		h = window.innerHeight;
		dpr = Math.min(window.devicePixelRatio || 1, 1.5);
		for (const c of [still, moving]) {
			c.width = Math.round(w * dpr);
			c.height = Math.round(h * dpr);
		}
		scene = maker(w, h);
		sctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
		sctx!.clearRect(0, 0, w, h);
		scene.still(sctx!);
		if (backgroundsStill()) {
			// One frame a few seconds in, so petals and sparks are already spread out.
			for (let i = 0; i < 40; i++) {
				mctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
				mctx!.clearRect(0, 0, w, h);
				scene.frame(mctx!, 4 + i * 0.15, 0.15);
			}
			still.style.opacity = '';
		}
	}

	function tick(now: number) {
		if (stopped) return;
		raf = requestAnimationFrame(tick);
		if (!scene || backgroundsStill()) return;
		// About 30 frames a second in front, 10 behind other windows.
		const away = root.classList.contains('window-away');
		const gap = away ? 100 : 33;
		if (now - last < gap) return;
		const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 30;
		last = now;
		elapsed += dt;
		mctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
		mctx!.clearRect(0, 0, w, h);
		scene.frame(mctx!, elapsed, dt);
		if (scene.stillOpacity) still.style.opacity = String(clamp(scene.stillOpacity(elapsed), 0, 1));
	}

	let resizeTimer = 0;
	const onResize = () => {
		clearTimeout(resizeTimer);
		resizeTimer = window.setTimeout(build, 200);
	};
	const onPointer = (e: PointerEvent) => {
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		pointer.at = performance.now();
	};
	let wasStill = backgroundsStill();
	const watcher = new MutationObserver(() => {
		if (Boolean(scene) && backgroundsStill() !== wasStill) {
			wasStill = backgroundsStill();
			build();
		}
	});
	build();
	raf = requestAnimationFrame(tick);
	window.addEventListener('resize', onResize);
	window.addEventListener('pointermove', onPointer, { passive: true });
	watcher.observe(root, { attributes: true, attributeFilter: ['data-motion'] });
	return () => {
		stopped = true;
		cancelAnimationFrame(raf);
		clearTimeout(resizeTimer);
		window.removeEventListener('resize', onResize);
		window.removeEventListener('pointermove', onPointer);
		watcher.disconnect();
		still.style.opacity = '';
	};
}

/** A still of a theme's scene for its card in Settings, as if the window were 1280 × 720. */
export function paintPreview(theme: string, target: HTMLCanvasElement): void {
	const maker = SCENES[RENAMED[theme] ?? theme];
	const ctx = target.getContext('2d');
	if (!maker || !ctx) return;
	const W = 1280, H = 720;
	const scene = maker(W, H);
	const stillLayer = canvas(W, H);
	scene.still(stillLayer.getContext('2d')!);
	const moving = canvas(W, H);
	const m = moving.getContext('2d')!;
	for (let i = 0; i < 70; i++) {
		m.clearRect(0, 0, W, H);
		scene.frame(m, 2 + i * 0.15, 0.15);
	}
	const scale = Math.max(target.width / W, target.height / H);
	const dx = (target.width - W * scale) / 2, dy = (target.height - H * scale) / 2;
	ctx.clearRect(0, 0, target.width, target.height);
	ctx.drawImage(stillLayer, dx, dy, W * scale, H * scale);
	ctx.drawImage(moving, dx, dy, W * scale, H * scale);
}

/** The game page's own moving background, if `pathname` is one of the games. */
export function gameSceneFor(pathname: string): string | null {
	if (/^\/games\/?$/.test(pathname)) return 'game-hub';
	if (/^\/games\/movie(\/|$)/.test(pathname)) return 'game-freeze';
	if (/^\/catasong\/anime(\/|$)/.test(pathname)) return 'game-anisong';
	if (/^\/catasong(\/|$)/.test(pathname)) return 'game-catasong';
	return null;
}
