/**
 * Downloads ahead giving way (src/lib/server/lineRoom.ts), on a pretend line: nothing goes over the
 * real one. `node scripts/dev/line-room-test.mjs` (about 7 minutes; with a number after it, only that line: 25).
 *
 * The pretend line carries so many bytes a second and has a router whose queue holds most of a second,
 * as home routers do. Ten downloads pull on it; a "ping" (what a game or a Discord call feels) goes
 * through the same queue.
 */
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One line: `speed` bytes a second, `base` ms away, its queue at most `queue` ms long. */
function makeLine({ speed, base, queue }) {
	let busyUntil = 0;
	const line = {
		speed,
		waiting: () => Math.max(0, busyUntil - performance.now()),
		/** Sends this many bytes through: how long until they're here, or null when the queue is full (dropped). */
		send(bytes) {
			const waiting = line.waiting();
			if (waiting > queue) return null;
			busyUntil = Math.max(performance.now(), busyUntil) + (bytes / line.speed) * 1000;
			return base + busyUntil - performance.now();
		},
		ping: () => base + line.waiting()
	};
	return line;
}
let line;

// lineRoom.ts asks with net.connect: here the answer comes through the pretend line.
net.connect = () => {
	const socket = new EventEmitter();
	let gone = false;
	socket.destroy = () => (gone = true);
	const try_ = () => {
		if (gone) return;
		const took = line.send(60);
		if (took === null) setTimeout(try_, 1000);
		else setTimeout(() => !gone && socket.emit('connect'), took);
	};
	try_();
	return socket;
};
syncBuiltinESMExports();
let giveWay, beforeDownloads, lineState;
/** A computer on this line, just started: nothing remembered of another one. */
async function onLine(made) {
	line = made;
	({ giveWay, beforeDownloads, lineState } = await import(`../../src/lib/server/lineRoom.ts?line=${made.speed}`));
	beforeDownloads();
	await sleep(600);
}

/** A server's download over the line, as fast as it goes: 64 KB at a time, more and more of them on their way (6 at most). */
async function* download(bytes) {
	const CHUNK = 65_536;
	let sent = 0;
	const coming = [];
	const next = () => {
		if (sent >= bytes) return;
		sent += CHUNK;
		coming.push((async () => {
			for (;;) {
				const took = line.send(CHUNK);
				if (took === null) await sleep(60 + Math.random() * 60);
				else return sleep(took);
			}
		})());
	};
	next();
	while (coming.length) {
		await coming.shift();
		next();
		if (coming.length < 6) next();
		yield CHUNK;
	}
}

/** Ten at once for `seconds`; what came and what a ping felt, in two halves. */
async function run(name, seconds, { gentle, soon = () => false, after }) {
	const until = performance.now() + seconds * 1000;
	let got = 0;
	const pings = [];
	const workers = Array.from({ length: 10 }, async () => {
		while (performance.now() < until) {
			for await (const bytes of download(4_000_000)) {
				got += bytes;
				if (gentle) await giveWay(bytes, soon);
				if (performance.now() > until) break;
			}
		}
	});
	const watch = (async () => {
		const began = performance.now();
		let last = 0;
		while (performance.now() < until) {
			await sleep(100);
			if (performance.now() - began > after * 1000) pings.push(line.ping());
			else last = got;
		}
		return last;
	})();
	await Promise.race([Promise.all(workers), sleep(seconds * 1000 + 300)]);
	const before = await watch;
	pings.sort((a, b) => a - b);
	const at = (p) => Math.round(pings[Math.floor((pings.length - 1) * p)]);
	const mbps = ((got - before) * 8) / (seconds - after) / 1e6;
	console.log(`${name.padEnd(58)} ${mbps.toFixed(0).padStart(4)} of ${((line.speed * 8) / 1e6).toFixed(0)} Mbps   ping middle ${String(at(0.5)).padStart(4)} ms, worst tenth ${String(at(0.9)).padStart(4)} ms   ${JSON.stringify(lineState())}`);
	return { mbps, middle: at(0.5), bad: at(0.9) };
}

const problems = [];
const must = (ok, what) => { if (!ok) problems.push(what); };

// A line with room: more than the downloads can take (each server here gives what 6 chunks at 12 ms allow).
await onLine(makeLine({ speed: 4e9 / 8, base: 12, queue: 600 }));
const fast = await run('4000 Mbps, giving way', 20, { gentle: true, after: 3 });
const fastOld = await run('4000 Mbps, as it was', 10, { gentle: false, after: 3 });
must(fast.mbps > fastOld.mbps * 0.85, 'nothing slowed on a line with room');

for (const mbit of process.argv[2] ? [Number(process.argv[2])] : [12, 25, 100]) {
	// A long queue, as many cable and DSL lines have.
	await onLine(makeLine({ speed: (mbit * 1e6) / 8, base: 12, queue: 600 }));
	const old = await run(`${mbit} Mbps, as it was`, 12, { gentle: false, after: 4 });
	must(old.middle > 200, 'the pretend line should clog without giving way');
	await sleep(1500);
	const now = await run(`${mbit} Mbps, giving way (after its first 12 s)`, 60, { gentle: true, after: 12 });
	must(now.middle < 60 && now.bad < 110, `${mbit}: ping should be near its usual`);
	must(now.mbps > mbit * 0.55, `${mbit}: and the line still well used`);
	// The player gets near: full speed at once, and back to giving way afterwards.
	const soon = await run(`${mbit} Mbps, the player nearly there`, 10, { gentle: true, soon: () => true, after: 1 });
	must(soon.mbps > mbit * 0.85, `${mbit}: what plays soon is never held up`);
	const again = await run(`${mbit} Mbps, giving way again`, 30, { gentle: true, after: 8 });
	must(again.middle < 60, `${mbit}: ping back near its usual`);
	must(again.mbps > mbit * 0.45, `${mbit}: and not crawling because the player took the line a while`);
	await sleep(1500);
}

console.log(problems.length ? `NOT RIGHT:\n- ${problems.join('\n- ')}` : 'All as it should be.');
process.exit(problems.length ? 1 : 0);
