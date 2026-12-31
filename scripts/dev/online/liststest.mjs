// People's own lists between Catalogs (src/lib/server/myLists.ts, listsOnline.ts and the worker's
// /v1/lists), through three running test Catalogs and the local meeting point:
//   node scripts/dev/meeting-local.mjs . <scratch>/meeting.db 8787
//   three built servers on library copies or empty libraries, each with
//     settings.onlineUrl = http://127.0.0.1:8787 (scripts/dev/meeting-local-prep.mjs)
//   node scripts/dev/online/liststest.mjs <A> <B> <A2> [meeting point] [join code]
// A and B are friends; A2 is A's other computer. Nothing here may run against a real library.
// With `npx wrangler dev` as the meeting point (cloud/README.md) the live news is tried too.
const [A, B, A2, SERVER = 'http://127.0.0.1:8787', JOIN = 'LOCALTEST'] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, detail = '') => {
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`);
	if (!ok) failed++;
};
const ask = async (base, path, method = 'GET', body) => {
	const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: body === undefined ? undefined : JSON.stringify(body) });
	return { status: r.status, data: await r.json().catch(() => null) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Asks until `ok` is happy with the answer, at most `most` ms. */
async function until(get, ok, most = 12_000) {
	const end = Date.now() + most;
	let last = await get();
	while (!ok(last) && Date.now() < end) {
		await sleep(400);
		last = await get();
	}
	return last;
}
/** A page's line for news (/api/online/news): the names of the events it gets, with when. */
function listen(base) {
	const heard = [];
	const stop = new AbortController();
	(async () => {
		const reader = (await fetch(`${base}/api/online/news`, { signal: stop.signal })).body.getReader();
		const decoder = new TextDecoder();
		for (let r = await reader.read(); !r.done; r = await reader.read())
			for (const [, name] of decoder.decode(r.value, { stream: true }).matchAll(/^event: (.*)$/gm)) heard.push({ name, at: Date.now() });
	})().catch(() => {});
	return { heard, stop: () => stop.abort() };
}
const film = (id, title, year) => ({ key: `tmdb:movie:${id}`, title, year, type: 'movie', poster: `https://image.tmdb.org/t/p/w342/${id}.jpg` });

// Everyone online: A and B with the join code, A2 with A's link code.
for (const [base, name] of [[A, 'Ann'], [B, 'Ben']]) {
	const joined = await ask(base, '/api/online', 'POST', { action: 'connect', join: JOIN, name });
	check(`${name} is online`, joined.status === 200, JSON.stringify(joined));
}
const link = (await ask(A, '/api/online/c/link/code', 'POST', {})).data?.code;
check("A2 joins as Ann", (await ask(A2, '/api/online', 'POST', { action: 'connect', link })).status === 200);
const benId = (await ask(B, '/api/online/c/friends')).data?.me?.id;
const code = (await ask(A, '/api/online/c/friends/code', 'POST', {})).data?.code;
check('Ben asks Ann', (await ask(B, '/api/online/c/friends/add', 'POST', { code })).status === 200);
check("Ann sees Ben's request", (await ask(A, '/api/online/c/friends')).data?.requests?.some((r) => r.id === benId));
await ask(A, '/api/online/c/friends/answer', 'POST', { from: benId, yes: true });
check('Ann and Ben are friends', Boolean((await ask(A, '/api/online/c/friends')).data?.friends?.find((f) => f.id === benId)));
const ann = (await ask(A, '/api/online/c/friends')).data.me.id;

// Making one, and what can't be.
check('no name, no list', (await ask(A, '/api/lists', 'POST', { name: '  ' })).status === 400);
check('a title without an id is refused', (await ask(A, '/api/lists', 'POST', { name: 'x', title: { key: 'manual:1', title: 'Typed in' } })).status === 400);
const made = (await ask(A, '/api/lists', 'POST', { name: 'Rainy days', about: 'For the sofa', ranked: true, title: film(550, 'Fight Club', '1999') })).data;
check('a list is made', /^[a-z0-9]{14}$/.test(made?.id ?? ''), JSON.stringify(made));
const list = `/api/lists/${made.id}`;
await ask(A, `${list}/titles`, 'POST', film(680, 'Pulp Fiction', '1994'));
await ask(A, `${list}/titles`, 'POST', film(13, 'Forrest Gump', '1994'));
await ask(A, `${list}/titles`, 'POST', film(13, 'Forrest Gump', '1994'));
const mine = (await ask(A, '/api/lists?key=tmdb:movie:13')).data.lists.find((l) => l.id === made.id);
check('three titles, the same one only once, and Forrest Gump is ticked', mine?.count === 3 && mine.has === true, JSON.stringify(mine));

// Private: Ben sees nothing.
await sleep(2500);
const theirs = () => ask(B, '/api/online/c/lists').then((r) => r.data?.lists ?? null);
const onProfile = () => ask(B, `/api/online/c/people/${ann}/lists`).then((r) => r.data?.lists ?? null);
check("a private list isn't seen by friends", (await theirs())?.length === 0 && (await onProfile())?.length === 0);

// Public.
await ask(A, list, 'PATCH', { shared: true });
let seen = await until(theirs, (l) => l?.length === 1);
check('public: on the friend\'s Watch list page', seen?.[0]?.name === 'Rainy days' && seen[0].owner.name === 'Ann' && seen[0].count === 3 && seen[0].ranked === true && seen[0].posters.length === 3, JSON.stringify(seen));
check('and on her profile', (await onProfile())?.[0]?.id === made.id);
const page = await fetch(`${B}/friends/${ann}/lists/${made.id}`).then((r) => r.text());
check('its page has the titles in order', page.indexOf('Fight Club') > 0 && page.indexOf('Fight Club') < page.indexOf('Pulp Fiction') && page.indexOf('Pulp Fiction') < page.indexOf('Forrest Gump'));

// A new order, and a title hidden from friends.
await ask(A, list, 'PATCH', { order: ['tmdb:movie:13', 'tmdb:movie:550', 'tmdb:movie:680'] });
await ask(A, '/api/online', 'POST', { action: 'hideTitle', title: 'Pulp Fiction', key: 'tmdb:movie:680', hidden: true });
seen = await until(theirs, (l) => l?.[0]?.count === 2 && l[0].posters[0]?.includes('/13.jpg'));
check('the new order, without the hidden title', seen?.[0]?.count === 2 && seen[0].posters[0].includes('/13.jpg'), JSON.stringify(seen));

// Ben's own copy: private, and his to change.
const copy = (await ask(B, '/api/lists', 'POST', { copy: { account: ann, list: made.id } })).data;
const bens = (await ask(B, '/api/lists?key=tmdb:movie:13')).data.lists.find((l) => l.id === copy?.id);
check('a copy of it', bens?.name === 'Rainy days' && bens.count === 2 && bens.has, JSON.stringify(bens));
check("Ann can't see Ben's copy", (await ask(A, '/api/online/c/lists')).data?.lists?.length === 0);

// Sent to Ben only. Cat is Ann's friend too, on a Catalog from before lists (asked for by hand here).
const house = (await ask(SERVER, '/v1/houses', 'POST', { join: JOIN, name: 'Cat' })).data;
const cat = async (path, method = 'GET', body) => {
	const r = await fetch(SERVER + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${house.house}.${house.key}`, 'X-Catalog-Profile': '0', 'X-Catalog-Name': 'Cat' }, body: body && JSON.stringify(body) });
	return { status: r.status, data: await r.json().catch(() => null) };
};
const more = (await ask(A, '/api/online/c/friends/code', 'POST', {})).data?.code;
check('Cat asks Ann', (await cat('/v1/friends/add', 'POST', { code: more })).status === 200);
const catRequest = (await ask(A, '/api/online/c/friends')).data?.requests?.find((r) => r.name === 'Cat');
check("Ann sees Cat's request", Boolean(catRequest));
await ask(A, '/api/online/c/friends/answer', 'POST', { from: catRequest?.id, yes: true });
const gift = (await ask(A, '/api/lists', 'POST', { name: 'For Ben', title: film(603, 'The Matrix', '1999') })).data;
const giftAt = `/api/lists/${gift.id}`;
const who = (await ask(A, `${giftAt}/send`)).data;
const ben = who?.friends?.find((f) => f.name === 'Ben')?.id;
check('who it can go to', who?.ready === true && who.friends.length === 2 && Boolean(ben) && who.friends.every((f) => f.sentAt === null), JSON.stringify(who));
check('not to a stranger', (await ask(A, `${giftAt}/send`, 'POST', { to: ['ABCDEFGHJKLMNPQR'] })).status === 403);
check('not to nobody', (await ask(A, `${giftAt}/send`, 'POST', { to: [] })).status === 400);
const empty = (await ask(A, '/api/lists', 'POST', { name: 'Empty' })).data;
check('not an empty one', (await ask(A, `/api/lists/${empty.id}/send`, 'POST', { to: [ben] })).status === 400);
await ask(A, `/api/lists/${empty.id}`, 'DELETE');

const line = listen(B);
await sleep(1500);
const cards = () => ask(B, '/api/notifications').then((r) => r.data);
const sentAt = Date.now();
const went = await ask(A, `${giftAt}/send`, 'POST', { to: [ben], note: 'Start here' });
check('sent', went.status === 200 && went.data.sent[0] === ben, JSON.stringify(went));
const live = (await fetch(`${B}/api/diagnostics`).then((r) => r.json())).onlinePush;
const news = await until(async () => line.heard.find((e) => e.name === 'notice'), Boolean, 4000);
if (live?.live) check('Ben hears at once', Boolean(news));
console.log(news ? `     (heard ${news.at - sentAt} ms after sending)` : `     (no live news with this meeting point: ${JSON.stringify(live)})`);
line.stop();
const card = (await cards())?.items?.[0];
check('a card on his Home', card?.kind === 'list' && card.title === 'For Ben' && card.note === 'Start here' && card.from.name === 'Ann' && !card.seen && card.href === `/friends/${ann}/lists/${gift.id}`, JSON.stringify(card));
check('one unread', (await cards())?.unread === 1);
const bens2 = async () => (await theirs())?.find((l) => l.id === gift.id);
check('on his Watch list page, as sent to him', (await bens2())?.sent === true && (await onProfile())?.find((l) => l.id === gift.id)?.sent === true);
const opened = () => fetch(`${B}${card.href}`).then(async (r) => ({ status: r.status, text: await r.text() }));
check('it opens', (await opened()).status === 200 && (await opened()).text.includes('The Matrix'));
check('who has it', (await ask(A, `${giftAt}/send`)).data.friends.find((f) => f.id === ben)?.sentAt > 0);

const catsView = async () => [(await cat('/v1/lists')).data.lists.some((l) => l.id === gift.id), (await cat(`/v1/people/${ann}/lists`)).data.lists.some((l) => l.id === gift.id), (await cat(`/v1/people/${ann}/lists/${gift.id}`)).status];
check("Cat can't see it", JSON.stringify(await catsView()) === '[false,false,404]', JSON.stringify(await catsView()));
await ask(A, `${giftAt}/send`, 'POST', { to: ['ABCDEFGHJKLMNPQR', (await ask(A, `${giftAt}/send`)).data.friends.find((f) => f.name === 'Cat').id] });
check('sent to Cat as well: she can', (await catsView())[2] === 200);
check('an older Catalog gets no card it has no page for', (await cat('/v1/notifications')).data.items.length === 0 && (await cat('/v1/notifications?lists=1')).data.items.length === 1);

// It stays up to date, though it's private.
await ask(A, `${giftAt}/titles`, 'POST', film(604, 'The Matrix Reloaded', '2003'));
check('a title added later reaches him', (await until(bens2, (l) => l?.count === 2))?.count === 2);
await ask(A, giftAt, 'PATCH', { name: 'For Ben and Cat' });
check('a new name too', (await until(bens2, (l) => l?.name === 'For Ben and Cat'))?.name === 'For Ben and Cat');

// Read, sent again (one card, unread), taken back.
await ask(B, '/api/notifications', 'POST', { id: card.id });
check('read', (await cards())?.unread === 0);
await ask(A, `${giftAt}/send`, 'POST', { to: [ben] });
check('sent again: one card, unread', (await cards())?.items.filter((c) => c.kind === 'list').length === 1 && (await cards()).unread === 1);
check('taken back', (await ask(A, `${giftAt}/send`, 'DELETE', { friend: ben })).status === 200);
check('gone for him, card and all', !(await bens2()) && (await cards())?.items.length === 0 && (await opened()).status === 404);
await ask(A, giftAt, 'PATCH', { about: 'Changed after it was taken back' });
await sleep(2500);
check('and it stays gone', !(await bens2()) && (await catsView())[2] === 200);
await ask(A, giftAt, 'DELETE');
check('deleted: gone for Cat, card and all', (await until(async () => (await catsView())[2], (s) => s === 404)) === 404 && (await cat('/v1/notifications?lists=1')).data.items.length === 0);

// A recommendation still arrives as before, and rings too.
const rec = await ask(A, '/api/recommend', 'POST', { to: ben, tkey: 'tmdb:movie:13', title: 'Forrest Gump', href: '/title/tmdb/movie%3A13' });
check('a recommendation still gets there', rec.status === 200 && (await cards())?.items[0]?.kind === 'recommend', JSON.stringify(rec));

// Ann's other computer.
const onA2 = () => ask(A2, '/api/lists?key=tmdb:movie:680').then((r) => r.data.lists.find((l) => l.id === made.id));
await ask(A2, '/api/online', 'POST', { action: 'syncNow' });
let other = await until(onA2, (l) => l?.count === 3, 40_000);
check('her other computer has it, the hidden title too', other?.count === 3 && other.has === true, JSON.stringify(other));

// Private again, then deleted: gone for friends, and from the other computer.
await ask(A, list, 'PATCH', { shared: false });
check('private again: gone for friends', (await until(theirs, (l) => l?.length === 0))?.length === 0);
await ask(A, list, 'PATCH', { shared: true });
await until(theirs, (l) => l?.length === 1);
check('deleting it', (await ask(A, list, 'DELETE')).status === 200 && (await ask(A, list, 'PATCH', { name: 'x' })).status === 404);
check('deleted: gone for friends', (await until(theirs, (l) => l?.length === 0))?.length === 0);
other = await until(async () => {
	await ask(A2, '/api/online', 'POST', { action: 'syncNow' });
	return onA2();
}, (l) => !l, 20_000);
check('and from her other computer', !other, JSON.stringify(other));

// A stranger, and the sharing switch.
const second = (await ask(A, '/api/lists', 'POST', { name: 'Shared', shared: true, title: film(27205, 'Inception', '2010') })).data;
await until(theirs, (l) => l?.length === 1);
await ask(A, '/api/online', 'POST', { action: 'switches', share: false });
check('sharing off: gone for friends', (await until(theirs, (l) => l?.length === 0))?.length === 0);
await ask(A, '/api/online', 'POST', { action: 'switches', share: true });
check('sharing on: back again', (await until(theirs, (l) => l?.length === 1))?.length === 1);
await ask(B, `/api/online/c/friends/${ann}`, 'DELETE');
check('no longer friends: no lists', (await theirs())?.length === 0 && (await ask(B, `/api/online/c/people/${ann}/lists`)).status === 403);
const shut = await fetch(`${B}/friends/${ann}/lists/${second.id}`);
check('nor by its address', shut.status === 403, String(shut.status));

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
