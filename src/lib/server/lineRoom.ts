/**
 * Room on the line for everything else.
 *
 * A download as fast as the line goes fills the router's queue, and whatever else is on the line
 * waits behind it: a game's ping jumps, and a Discord stream falls apart into blocks (the owner's
 * picture of a friend's, 2026-12-13). So what Catalog downloads by itself (the rest of the episode,
 * the next one, a new one just out: episodeDownloads.ts) gives way: while it goes on, the line is
 * asked for an answer every few seconds, and when answers come well later than usual it's slowed
 * until they don't.
 *
 * Never what the player is about to show, nor what someone asked to download, and nothing at all on
 * a line with room to spare.
 */
import { connect } from 'node:net';

/** Who is asked: the name servers Catalog's own lookups use (secureDns.ts). */
const ASKED = ['8.8.8.8', '1.1.1.1'];
const EVERY_MS = 3000;
const NO_ANSWER_MS = 2000;
/** Answers this much later than usual: the line is full. */
const LATE_MS = 40;
/** "Usual" is the quickest answer of this long (a laptop gets another line, or a VPN). */
const USUAL_FOR_MS = 15 * 60 * 1000;
/** The slowest it goes, in bytes a second, all downloads together (4 Mbps). */
const LEAST = 500_000;
/** Once full, it stays a fifth under that for this long before trying for more. */
const TRY_MORE_MS = 2 * 60 * 1000;

/** (Not a reason to keep Catalog running while it closes.) */
const pause = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());

/* ------------------------------------------------ how long the line takes to answer */

let asked = 0;
let answers: { at: number; ms: number }[] = [];
const usual = () => Math.min(...answers.map((a) => a.ms));

const connects = (host: string) =>
	new Promise<number | null>((resolve) => {
		const began = performance.now();
		const socket = connect({ host, port: 443 });
		const end = (ms: number | null) => {
			clearTimeout(timer);
			socket.destroy();
			resolve(ms);
		};
		const timer = setTimeout(() => end(null), NO_ANSWER_MS);
		socket.once('connect', () => end(performance.now() - began));
		socket.on('error', () => end(null));
	});

/**
 * How long the line takes to answer now, in ms; null when nobody does. The quickest of three tries a
 * moment apart: one alone is often held up by Wi-Fi, or by this computer being busy.
 */
async function ask(): Promise<number | null> {
	const tries = await Promise.all([0, 120, 240].map((wait) => pause(wait).then(() => connects(ASKED[asked]))));
	const came = tries.filter((ms) => ms !== null);
	const now = Date.now();
	answers = answers.filter((a) => now - a.at < USUAL_FOR_MS);
	if (!came.length) {
		// (It answered before, so it's the line; if it never did, the other one is asked from now on.)
		if (answers.length) return NO_ANSWER_MS;
		asked = (asked + 1) % ASKED.length;
		return null;
	}
	const ms = Math.min(...came);
	answers.push({ at: now, ms });
	return ms;
}

/** Asks once while the line is still quiet (an episode is about to start), so there's a usual to go by. */
export function beforeDownloads(): void {
	if (Date.now() - (answers.at(-1)?.at ?? 0) > 60_000) void ask();
}

/* ------------------------------------------------ how fast what can wait may go */

/** Bytes a second for all of it together, with what can't wait counted in. */
let pace = Infinity;
/** When the line was last full, and how much was coming as it got full (not known: Infinity). */
let full = { at: 0, speed: Infinity };
/** Bytes that came since the last look. */
let came = 0;
let cameAt = 0;
let looking = false;

async function keepLooking(): Promise<void> {
	if (looking) return;
	looking = true;
	if (Date.now() - full.at > 10 * 60_000) {
		pace = Infinity;
		full.speed = Infinity;
	}
	while (Date.now() - cameAt < 10_000) {
		const began = Date.now();
		came = 0;
		await pause(EVERY_MS);
		const speed = (came / (Date.now() - began)) * 1000;
		let ms = await ask();
		// (Asked again to be sure: one late answer can be Wi-Fi's doing.)
		if (ms !== null && ms > usual() + LATE_MS) ms = await ask();
		if (ms === null) continue;
		if (ms > usual() + LATE_MS) {
			// (Still full from a moment ago: what came since was slowed already, and says nothing about
			// the line. Hardly anything coming: something else filled it.)
			if (Date.now() - full.at > 5 * EVERY_MS && speed > LEAST) full.speed = speed;
			full.at = Date.now();
			pace = Math.max(LEAST, Math.min(pace, speed) * 0.6);
		} else if (pace < Infinity) {
			// Back up quickly to just under where it got full, and later a little more at a time.
			const under = full.speed * 0.8;
			if (pace < under) pace = Math.min(under, pace * 1.3);
			else if (Date.now() - full.at > TRY_MORE_MS) pace *= 1.1;
			if (pace > Math.min(full.speed * 2, 1e9)) pace = Infinity;
		}
	}
	looking = false;
}

/** When the next bytes may go on: at most this far off, so nothing stands still altogether. */
let turn = 0;
const LONGEST_MS = 2000;

/**
 * After every bit of a download that can wait: holds it up for as long as the line needs. `soon` says
 * the player is nearly there, and is asked all along: from then on it goes as fast as it can.
 * Returns how long it was held up, in ms.
 */
export async function giveWay(bytes: number, soon: () => boolean): Promise<number> {
	const began = Date.now();
	came += bytes;
	cameAt = began;
	void keepLooking();
	if (pace === Infinity) return 0;
	turn = Math.min(began + LONGEST_MS, Math.max(turn, began) + (bytes / pace) * 1000);
	const mine = turn;
	while (Date.now() < mine && pace < Infinity && !soon()) await pause(Math.min(200, mine - Date.now()));
	return Date.now() - began;
}

/** For diagnostics: the line's usual and last answer time in ms, and what downloads ahead are held to (Mbps; null: nothing). */
export function lineState() {
	const last = answers.at(-1);
	return {
		usualMs: last ? Math.round(usual()) : null,
		lastMs: last ? Math.round(last.ms) : null,
		heldToMbps: looking && pace < Infinity ? Math.round((pace * 8) / 1e5) / 10 : null
	};
}
