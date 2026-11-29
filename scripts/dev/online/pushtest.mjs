// News the moment it happens (2026-11-18): a whisper and a room's change reach the other Catalog's
// pages in about a second, through the meeting point's bells (cloud/src/worker.js, Bell) and each
// computer's socket (src/lib/server/onlinePush.ts) and /api/online/news.
// Two EMPTY test Catalogs on 5297 (Ann) and 5301 (Ben) whose `onlineUrl` is a local meeting point
// (cloud/README.md, "Trying a change before it goes online"), never the real one.
//   node scripts/dev/online/pushtest.mjs
const A = 'http://127.0.0.1:5297', B = 'http://127.0.0.1:5301';

let failed = 0;
const check = (name, ok, extra = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};
async function ask(base, path, method = 'GET', body) {
	const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
	return { status: r.status, data: await r.json().catch(() => null) };
}
const c = (base, path, method, body) => ask(base, `/api/online/c/${path}`, method, body);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A page's line for news, as server-sent events: every event kept, with when it came. */
function listen(base) {
	const events = [];
	const stop = new AbortController();
	(async () => {
		const response = await fetch(`${base}/api/online/news`, { signal: stop.signal });
		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let end;
			while ((end = buffer.indexOf('\n\n')) >= 0) {
				const block = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				const event = /^event: (.*)$/m.exec(block)?.[1];
				const data = /^data: (.*)$/m.exec(block)?.[1];
				if (event) events.push({ at: Date.now(), event, data: data ? JSON.parse(data) : null });
			}
		}
	})().catch(() => {});
	return {
		events,
		close: () => stop.abort(),
		/** The first event after `from` (an index) that `match` takes, waited for up to `ms`. */
		async next(match, from, ms = 5000) {
			const until = Date.now() + ms;
			while (Date.now() < until) {
				const found = events.slice(from).find(match);
				if (found) return found;
				await wait(20);
			}
			return null;
		}
	};
}

for (const [base, name] of [[A, 'Ann'], [B, 'Ben']]) check(`${name} joins`, (await ask(base, '/api/online', 'POST', { action: 'connect', join: 'TESTJOIN', name })).status === 200);
let ann = (await c(B, 'friends')).data?.friends?.find((f) => f.name === 'Ann');
let ben = (await c(A, 'friends')).data?.friends?.find((f) => f.name === 'Ben');
if (!ann || !ben) {
	const code = (await c(A, 'friends/code', 'POST', {})).data?.code;
	check('Ben adds Ann', (await c(B, 'friends/add', 'POST', { code })).status === 200);
	ann = (await c(B, 'friends')).data?.friends?.find((f) => f.name === 'Ann');
	ben = (await c(A, 'friends')).data?.friends?.find((f) => f.name === 'Ben');
}
check('both ids known', Boolean(ann?.id && ben?.id));

const benPage = listen(B);
const live = await benPage.next((e) => e.event === 'live' && e.data.live, 0, 15000);
check("Ben's page hears news comes live", Boolean(live), JSON.stringify(benPage.events.map((e) => e.event)));

// Where Ben's page stands, as chat.svelte.ts starts.
let last = (await c(B, 'messages?after=')).data?.last ?? 0;

// A whisper: from Ann's POST to Ben's page having it.
for (let n = 1; n <= 3; n++) {
	const from = benPage.events.length;
	const t = Date.now();
	const sent = await c(A, 'messages', 'POST', { to: ben.id, text: `hello ${n}` });
	const heard = await benPage.next((e) => e.event === 'msg', from);
	const got = heard ? (await c(B, `messages?after=${last}`)).data : null;
	const message = got?.messages?.find((m) => m.text === `hello ${n}`);
	if (got?.last) last = got.last;
	check(`whisper ${n} shows on Ben's page`, Boolean(heard && message && heard.data.id === sent.data?.message?.id), `${Date.now() - t} ms from send to having it (bell after ${heard ? heard.at - t : '-'} ms)`);
}

// A whisper to someone else isn't news on Ben's page (only his own person's are).
const annPage = listen(A);
await annPage.next((e) => e.event === 'live' && e.data.live, 0, 15000);
let from = benPage.events.length;
const fromA = annPage.events.length;
await c(B, 'messages', 'POST', { to: ann.id, text: 'back at you' });
check("Ben's whisper rings Ann's page", Boolean(await annPage.next((e) => e.event === 'msg', fromA)));
check('and not his own', !(await benPage.next((e) => e.event === 'msg', from, 1500)));

// A room: Ann starts it, Ben joins, Ann plays.
const room = (await c(A, 'rooms', 'POST', { title: 'Inception', type: 'movie', year: '2010', playing: false, position: 0 })).data;
check('Ann starts a room', /^[A-Z0-9]{6}$/.test(room?.code ?? ''));
from = annPage.events.length;
await c(B, `rooms/${room.code}/join?msg=`, 'POST', {});
const came = await annPage.next((e) => e.event === 'room' && e.data.code === room.code, from);
check('Ben joining rings Ann', Boolean(came));
from = benPage.events.length;
let t = Date.now();
await c(A, `rooms/${room.code}/state`, 'PUT', { title: 'Inception', type: 'movie', year: '2010', playing: true, position: 30 });
let rang = await benPage.next((e) => e.event === 'room' && e.data.code === room.code, from);
const looked = rang ? (await c(B, `rooms/${room.code}?rev=1&people=&msg=${last}`)).data : null;
check("Ann's play reaches Ben's page", Boolean(rang && looked?.state?.playing === true), `${Date.now() - t} ms from play to Ben having it (bell after ${rang ? rang.at - t : '-'} ms)`);
from = benPage.events.length;
t = Date.now();
await c(A, 'messages', 'POST', { room: room.code, text: 'popcorn' });
rang = await benPage.next((e) => e.event === 'room', from);
check("a room line rings Ben's page", Boolean(rang), rang ? `${rang.at - t} ms` : '');
from = annPage.events.length;
await c(B, `rooms/${room.code}/leave`, 'POST', {});
check('Ben leaving rings Ann', Boolean(await annPage.next((e) => e.event === 'room', from)));
await c(A, `rooms/${room.code}/leave`, 'POST', {});

// Offline for now: the page hears news isn't live; back online: live again, and told to look once.
from = benPage.events.length;
await ask(B, '/api/online', 'POST', { action: 'disconnect' });
check('offline: not live', Boolean(await benPage.next((e) => e.event === 'live' && !e.data.live, from)));
from = benPage.events.length;
await ask(B, '/api/online', 'POST', { action: 'connect', join: 'TESTJOIN', name: 'Ben' });
check('back: live again', Boolean(await benPage.next((e) => e.event === 'live' && e.data.live, from, 15000)));
check('and told to look once', Boolean(await benPage.next((e) => e.event === 'resync', from, 3000)));

let state = (await ask(B, '/api/diagnostics')).data?.onlinePush;
check('diagnostics say live, with screens listening', state?.live === true && state.listening >= 1 && state.serverHasBells === true, JSON.stringify(state));
benPage.close();
annPage.close();
// With `--slow`: no screen listening for two minutes closes the socket (its pings count toward the free allowance).
if (process.argv.includes('--slow')) {
	await wait(2 * 60_000 + 5000);
	state = (await ask(B, '/api/diagnostics')).data?.onlinePush;
	check('nobody listening: socket closed after two minutes', state?.live === false && state.listening === 0, JSON.stringify(state));
	const again = listen(B);
	const t = Date.now();
	check('a screen listening again opens it at once', Boolean(await again.next((e) => e.event === 'live' && e.data.live, 0, 10000)), `${Date.now() - t} ms`);
	again.close();
}
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
