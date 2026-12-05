import { decode } from 'jpeg-js';

const SIZE = 16;

export function frameDetail(bytes: Uint8Array): number {
	try {
		const { data, width, height } = decode(bytes, { useTArray: true, maxResolutionInMP: 9, maxMemoryUsageInMB: 96 });
		const samples = 96;
		const grid = new Uint8Array(samples * samples);
		const tones = new Uint32Array(256);
		for (let y = 0; y < samples; y++) for (let x = 0; x < samples; x++) {
			const i = (Math.floor((y + .5) * height / samples) * width + Math.floor((x + .5) * width / samples)) * 4;
			grid[y * samples + x] = Math.round(.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]);
		}
		const darkRow = (y: number) => grid.subarray(y * samples, (y + 1) * samples).every((tone) => tone <= 12);
		let top = 0, bottom = samples;
		while (top < samples / 4 && darkRow(top)) top++;
		while (bottom > samples * 3 / 4 && darkRow(bottom - 1)) bottom--;
		for (const tone of grid.subarray(top * samples, bottom * samples)) tones[tone]++;
		const percentile = (p: number) => {
			let count = 0;
			for (let i = 0; i < tones.length; i++) {
				count += tones[i];
				if (count >= (bottom - top) * samples * p) return i;
			}
			return 255;
		};
		const low = percentile(.06);
		const high = percentile(.94);
		if (high <= 18 || low >= 237 || high - low < 12) return 0;
		let horizontal = 0, vertical = 0, count = 0;
		for (let y = top + 1; y < bottom - 1; y++) for (let x = 1; x < samples - 1; x++) {
			const i = y * samples + x;
			const center = grid[i] * 2;
			horizontal += Math.min(32, Math.abs(center - grid[i - 1] - grid[i + 1]));
			vertical += Math.min(32, Math.abs(center - grid[i - samples] - grid[i + samples]));
			count++;
		}
		const contrast = percentile(.85) - percentile(.15);
		return (Math.min(horizontal, vertical) / count) * Math.min(1, contrast / 36);
	} catch {
		return 0;
	}
}

export const usableDetail = (detail: number) => detail >= 1.15;
export const usableFrame = (bytes: Uint8Array) => usableDetail(frameDetail(bytes));

export function readableOpening<T>(frames: T[], detail: (frame: T) => number): T[] {
	if (frames.length < 2) return frames;
	const floor = Math.max(2.25, Math.max(...frames.map(detail)) * .25);
	const index = frames.findIndex((frame) => detail(frame) >= floor);
	const pick = index < 0 ? frames.reduce((best, frame, i) => detail(frame) > detail(frames[best]) ? i : best, 0) : index;
	return pick > 0 ? [frames[pick], ...frames.slice(0, pick), ...frames.slice(pick + 1)] : frames;
}

export function frameSignature(bytes: Uint8Array): number[] | null {
	try {
		const { data, width, height } = decode(bytes, { useTArray: true, maxResolutionInMP: 2, maxMemoryUsageInMB: 32 });
		const grid = [];
		for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
			let r = 0, g = 0, b = 0;
			for (const dy of [0.25, 0.75]) for (const dx of [0.25, 0.75]) {
				const i = (Math.floor((y + dy) * height / SIZE) * width + Math.floor((x + dx) * width / SIZE)) * 4;
				r += data[i]; g += data[i + 1]; b += data[i + 2];
			}
			grid.push(r / 4, g / 4, b / 4);
		}
		return grid;
	} catch {
		return null;
	}
}

function distance(a: number[], b: number[]) {
	return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
}

function clueScore(grid: number[], backdrop: number[] | null) {
	let subject = 0;
	let colour = 0;
	for (let y = 1; y < 12; y++) for (let x = 4; x < 12; x++) {
		const i = (y * SIZE + x) * 3;
		const [r, g, b] = [grid[i], grid[i + 1], grid[i + 2]];
		colour += Math.max(r, g, b) - Math.min(r, g, b);
		const warm = r > 85 && r > g + 9 && g > b + 3 && r - b < 105;
		const pale = Math.min(r, g, b) > 148 && Math.max(r, g, b) - Math.min(r, g, b) < 42;
		if (warm || pale) subject++;
	}
	// A centrally lit person (or an object with similar colours) is a weaker opening
	// than scenery. A close match to the film's official backdrop is a stronger clue.
	return subject / 88 + colour / (88 * 255) + (backdrop ? 1.5 * Math.max(0, 1 - distance(grid, backdrop) / 45) : 0);
}

export function sampleFrames<T>(all: T[], count: number, sampleSize = 12): T[] {
	const trim = all.length >= 16 ? Math.max(3, Math.floor(all.length * 0.08)) : all.length >= 10 ? 1 : 0;
	const middle = all.slice(trim, all.length - trim);
	if (middle.length < count) return [];
	const size = Math.min(sampleSize, middle.length);
	return Array.from({ length: size }, (_, i) => middle[Math.floor((i + 0.5) * middle.length / size)]);
}

type ScoredFrame = { address: string; signature: number[] | null };

export function rankFrames(candidates: ScoredFrame[], backdrop: number[] | null, count: number): string[] {
	const rated = candidates.flatMap(({ address, signature }) => signature ? [{ address, signature, score: clueScore(signature, backdrop) }] : [])
		.sort((a, b) => a.score - b.score);
	if (rated.length < count) {
		const known = new Set(rated.map(({ address }) => address));
		return [...rated.map(({ address }) => address), ...candidates.filter(({ address }) => !known.has(address)).map(({ address }) => address)].slice(0, count);
	}
	const selected = Array.from({ length: count }, (_, i) => rated[Math.round(i * (rated.length - 1) / (count - 1))]);
	return selected.map(({ address }) => address);
}
