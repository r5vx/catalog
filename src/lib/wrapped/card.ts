/**
 * The year on one picture, 1080 × 1350: Wrapped's last slide shows it, and "Save picture" keeps it.
 * It's drawn rather than laid out, so what's saved is exactly what's on the screen.
 */
import { runtime } from '$lib/constants';
import { translateLine } from '$lib/i18n/translate';
import { shortDay } from '$lib/dates';
import { saveFile } from '$lib/saveFile';
import { monthName, spread, type Wrapped, type WrappedTitle } from '$lib/wrapped';

const WIDTH = 1080;
const HEIGHT = 1350;
const EDGE = 64;
const NIGHT = '#0a0b0f';
const SOFT = 'rgb(255 255 255 / 68%)';

const LETTERS = '"Bricolage Grotesque", "Segoe UI", system-ui, sans-serif';
const BODY = 'system-ui, "Segoe UI", Roboto, sans-serif';

const say = (text: string) => translateLine(text) ?? text;

/** A picture that may be drawn and saved: asked for with CORS (TMDB and AniList allow it). Null when it can't be had. */
const picture = (src: string | null): Promise<HTMLImageElement | null> =>
	new Promise((done) => {
		if (!src) return done(null);
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => done(img);
		img.onerror = () => done(null);
		img.src = src;
		setTimeout(() => done(null), 8000);
	});

/** `text` cut to fit `room`, with "…". */
function fitted(c: CanvasRenderingContext2D, text: string, room: number): string {
	if (c.measureText(text).width <= room) return text;
	let cut = text;
	while (cut.length > 1 && c.measureText(`${cut}…`).width > room) cut = cut.slice(0, -1);
	return `${cut.trimEnd()}…`;
}

/** Writes `text`, smaller when it's wider than `room`. */
function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, { size, weight = 600, color = '#fff', room = Infinity, font = BODY }: { size: number; weight?: number; color?: string; room?: number; font?: string }) {
	c.font = `${weight} ${size}px ${font}`;
	const wide = c.measureText(text).width;
	if (wide > room) c.font = `${weight} ${Math.floor((size * room) / wide)}px ${font}`;
	c.fillStyle = color;
	c.fillText(text, x, y);
}

function drawPoster(c: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, width: number, corner: number) {
	const height = width * 1.5;
	c.save();
	c.beginPath();
	c.roundRect(x, y, width, height, corner);
	c.clip();
	c.fillStyle = '#1a1c23';
	c.fillRect(x, y, width, height);
	if (img) {
		// The middle of it, filling the box.
		const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
		const [w, h] = [img.naturalWidth * scale, img.naturalHeight * scale];
		c.drawImage(img, x + (width - w) / 2, y + (height - h) / 2, w, h);
	}
	c.restore();
}

/** The year in large digits with the posters showing through them (none to be had: white digits). */
async function drawYear(c: CanvasRenderingContext2D, year: number, posters: string[]) {
	const columns = 9;
	const images = await Promise.all(spread(posters).slice(0, columns * 3).map((src) => picture(src)));
	const pictures = images.filter((img) => img !== null);
	const wall = document.createElement('canvas');
	wall.width = WIDTH;
	wall.height = 440;
	const p = wall.getContext('2d');
	if (!p) return;
	p.save();
	p.translate(WIDTH / 2, 220);
	p.rotate(-0.08);
	const size = 152;
	if (!pictures.length) {
		p.fillStyle = '#fff';
		p.fillRect(-WIDTH, -WIDTH, WIDTH * 2, WIDTH * 2);
	}
	for (let i = 0; pictures.length && i < columns * 3; i++) {
		const column = i % columns;
		const row = Math.floor(i / columns);
		drawPoster(p, pictures[i % pictures.length], (column - columns / 2) * (size + 8), (row - 1.5) * (size * 1.5 + 8) + (column % 2 ? 60 : 0), size, 8);
	}
	p.restore();
	// Only what's inside the digits stays.
	p.globalCompositeOperation = 'destination-in';
	p.textAlign = 'center';
	p.textBaseline = 'alphabetic';
	p.letterSpacing = '-14px';
	p.font = `800 400px ${LETTERS}`;
	const wide = p.measureText(String(year)).width;
	p.font = `800 ${Math.floor((400 * (WIDTH - EDGE * 2 + 20)) / wide)}px ${LETTERS}`;
	p.fillText(String(year), WIDTH / 2 + 6, 372);
	c.drawImage(wall, 0, 6);
}

type Row = { title: WrappedTitle | null; name: string; value: string };

async function drawList(c: CanvasRenderingContext2D, heading: string, rows: Row[], x: number, y: number, width: number, accent: string) {
	write(c, say(heading), x, y, { size: 30, weight: 700, color: accent, room: width });
	const posters = await Promise.all(rows.map((row) => picture(row.title?.poster ?? null)));
	rows.forEach((row, i) => {
		const top = y + 26 + i * 86;
		const words = row.title ? x + 64 : x;
		if (row.title) drawPoster(c, posters[i], x, top, 48, 6);
		c.font = `600 27px ${BODY}`;
		write(c, fitted(c, row.name, x + width - words), words, top + 32, { size: 27 });
		write(c, row.value, words, top + 63, { size: 23, weight: 500, color: SOFT });
	});
}

export async function drawCard(canvas: HTMLCanvasElement, all: Wrapped, accent: string): Promise<void> {
	// What's kept from friends stays off it: this picture is for showing them.
	const open = <T extends WrappedTitle>(titles: T[]) => titles.filter((one) => !one.hidden);
	const secret = new Set(all.months.flatMap((month) => month.titles.filter((one) => one.hidden).map((one) => one.poster)));
	const w = { ...all, posters: all.posters.filter((src) => !secret.has(src)), mostWatched: open(all.mostWatched), rated: open(all.rated), marks: open(all.marks), binge: all.binge && !all.binge.title.hidden ? all.binge : null, session: all.session && !all.session.title.hidden ? all.session : null };
	await Promise.race([document.fonts.load(`800 100px ${LETTERS}`, '2026'), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
	// Drawn out of sight, then shown whole.
	const sheet = document.createElement('canvas');
	sheet.width = WIDTH;
	sheet.height = HEIGHT;
	const c = sheet.getContext('2d');
	if (!c) return;
	c.fillStyle = NIGHT;
	c.fillRect(0, 0, WIDTH, HEIGHT);
	c.textBaseline = 'alphabetic';
	const room = WIDTH - EDGE * 2;
	await drawYear(c, w.year, w.posters);

	const whose = w.name && w.name !== 'Me' ? w.name : '';
	write(c, say('Catalog Wrapped'), EDGE, 462, { size: 46, weight: 800, font: LETTERS, room: whose ? room * 0.6 : room });
	if (whose) {
		c.textAlign = 'right';
		c.font = `600 32px ${BODY}`;
		write(c, fitted(c, whose, room * 0.36), WIDTH - EDGE, 462, { size: 32, color: SOFT });
		c.textAlign = 'left';
	}

	// Hours, movies, episodes: those there are.
	const hours = Math.round(w.minutes.all / 60);
	const numbers = [
		{ n: hours, one: 'hour', many: 'hours' },
		{ n: w.counts.movies, one: 'movie', many: 'movies' },
		{ n: w.counts.episodes, one: 'episode', many: 'episodes' },
		{ n: w.manga?.chapters ?? 0, one: 'chapter', many: 'chapters' }
	].filter(({ n }) => n > 0).slice(0, 3);
	const each = room / Math.max(1, numbers.length);
	numbers.forEach(({ n, one, many }, i) => {
		write(c, n.toLocaleString('en-US'), EDGE + i * each, 590, { size: 108, weight: 800, font: LETTERS, room: each - 24 });
		write(c, say(n === 1 ? one : many), EDGE + i * each + 4, 632, { size: 30, color: SOFT, room: each - 24 });
	});

	// Two lists side by side, from what this year has.
	const lists: { heading: string; rows: Row[] }[] = [];
	if (w.mostWatched.length) lists.push({ heading: 'Most watched', rows: w.mostWatched.map((one) => ({ title: one, name: one.title, value: runtime(one.minutes) ?? '' })) });
	if (w.rated.length >= 3) lists.push({ heading: 'Highest rated', rows: w.rated.map((one) => ({ title: one, name: one.title, value: `★ ${one.rating.toFixed(1)}` })) });
	if (lists.length < 2 && w.genres.length) lists.push({ heading: 'Top genres', rows: w.genres.map((one) => ({ title: null, name: say(one.name), value: say(`${one.count} ${one.count === 1 ? 'title' : 'titles'}`) })) });
	if (lists.length < 2 && w.marks.length) lists.push({ heading: 'First and latest', rows: w.marks.map((one) => ({ title: one, name: one.title, value: `${say(one.mark)} · ${say(one.note)}` })) });
	const column = lists.length > 1 ? (room - 48) / 2 : room;
	await Promise.all(lists.slice(0, 2).map((list, i) => drawList(c, list.heading, list.rows, EDGE + i * (column + 48), 712, column, accent)));

	// Three facts along the bottom.
	const busiest = [...w.months].sort((a, b) => b.titles.length - a.titles.length)[0];
	const facts = [
		{ label: 'Longest sitting', value: w.session ? say(runtime(w.session.minutes) ?? '') : '' },
		{ label: 'Biggest binge', value: w.binge ? `${say(`${w.binge.episodes} episodes`)} · ${w.binge.title.title}` : '' },
		{ label: 'Top genre', value: w.genres[0] && !lists.slice(0, 2).some((list) => list.heading === 'Top genres') ? say(w.genres[0].name) : '' },
		{ label: 'Seen most', value: w.people[0]?.name ?? '' },
		{ label: 'Biggest day', value: w.biggest ? say(shortDay(w.biggest.day)) : '' },
		{ label: 'Biggest month', value: busiest ? say(monthName(busiest.month, 'long')) : '' }
	].filter(({ value }) => value).slice(0, 3);
	facts.forEach(({ label, value }, i) => {
		const x = EDGE + (i * room) / facts.length;
		const wide = room / facts.length - 24;
		write(c, say(label), x, 1246, { size: 25, color: SOFT, room: wide });
		write(c, value, x, 1288, { size: 35, weight: 800, font: LETTERS, room: wide });
	});

	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	canvas.getContext('2d')?.drawImage(sheet, 0, 0);
}

/** Keeps the picture: a phone's own share sheet has "Save Image", anything else downloads it. */
export async function saveCard(canvas: HTMLCanvasElement, name: string): Promise<void> {
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (!blob) return;
	const file = new File([blob], name, { type: 'image/png' });
	if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
		await navigator.share({ files: [file] }).catch(() => {});
		return;
	}
	saveFile(file, name);
}
