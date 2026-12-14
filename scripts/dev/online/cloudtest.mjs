// Tries every address of the meeting point with two pretend houses ("Test A", "Test B").
// node cloudtest.mjs <server address> <path to secrets.local.json>
import { readFileSync } from 'node:fs';
const [base, secretsFile] = process.argv.slice(2);
const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
let failed = 0;
const check = (name, ok, extra = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};
async function ask(path, { method = 'GET', body, house, profile = 0, admin } = {}) {
	const headers = { 'Content-Type': 'application/json' };
	if (house) headers.Authorization = `Bearer ${house.house}.${house.key}`;
	if (house) headers['X-Catalog-Profile'] = String(profile);
	if (admin) headers['X-Catalog-Admin'] = admin;
	const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
	let data = null;
	try { data = await r.json(); } catch {}
	return { status: r.status, data };
}

let r = await ask('/v1/info');
check('info', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
r = await ask('/v1/houses', { method: 'POST', body: { join: 'wrong', name: 'Nope' } });
check('wrong join code refused', r.status === 403);
r = await ask('/v1/friends', { house: { house: 'AAAAAAAAAAAA', key: 'nope' } });
check('unknown house refused', r.status === 401);
r = await ask('/v1/usage');
check('usage closed without the owner key', r.status === 403);
const before = (await ask('/v1/usage', { admin: secrets.ADMIN_KEY })).data?.installations;

const A = (await ask('/v1/houses', { method: 'POST', body: { join: secrets.JOIN_CODE, name: 'Test A' } })).data;
const B = (await ask('/v1/houses', { method: 'POST', body: { join: secrets.JOIN_CODE, name: 'Test B' } })).data;
check('two houses made', Boolean(A?.key && B?.key));
const usage = await ask('/v1/usage', { admin: secrets.ADMIN_KEY });
check('owner sees installations, including both newly registered houses', usage.status === 200 && usage.data.limits.requests === 100_000
	&& Boolean(before) && ['registered', 'last24h', 'last7d'].every((key) => usage.data.installations?.[key] === before[key] + 2));
r = await ask('/v1/friends', { house: { house: A.house, key: B.key } });
check("another house's key refused", r.status === 401);

const helloA = (await ask('/v1/hello', { method: 'POST', house: A, body: { name: 'Ann' } })).data;
const helloB = (await ask('/v1/hello', { method: 'POST', house: B, body: { name: 'Bob' } })).data;
check('hello', helloA.account.name === 'Ann' && helloB.account.name === 'Bob' && helloA.account.id !== helloB.account.id);

// friends
const fcode = (await ask('/v1/friends/code', { method: 'POST', house: A })).data.code;
r = await ask('/v1/friends/add', { method: 'POST', house: A, body: { code: fcode } });
check('own friend code refused', r.status === 400 || r.status === 404, String(r.status));
const fcode2 = (await ask('/v1/friends/code', { method: 'POST', house: A })).data.code;
r = await ask('/v1/friends/add', { method: 'POST', house: B, body: { code: fcode2.toLowerCase() } });
check('friend added', r.status === 200 && r.data.name === 'Ann');
r = await ask('/v1/friends/add', { method: 'POST', house: B, body: { code: fcode2 } });
check('reusing a lasting friend code does not duplicate a friendship', r.status === 400 && /friends already/.test(r.data.error));
await ask('/v1/presence', { method: 'PUT', house: A, body: { title: 'Test Show', type: 'tv', season: 2, episode: 3, year: 2020, poster: 'https://evil.example/x.png' } });
r = await ask('/v1/friends', { house: B });
check("friend's watching shown", r.data.friends.length === 1 && r.data.friends[0].watching?.title === 'Test Show' && r.data.friends[0].watching.poster === '', JSON.stringify(r.data.friends[0]?.watching));
await ask('/v1/seen', { method: 'PUT', house: A, body: { reset: true, add: [{ key: 'tmdb:603', title: 'The Matrix', rating: 9 }, { key: 'bad key', title: 'x' }] } });
r = await ask('/v1/seen?key=tmdb:603', { house: B });
check("friends who've seen it", r.data.friends.length === 1 && r.data.friends[0].name === 'Ann' && r.data.friends[0].rating === 9);
r = await ask('/v1/seen?key=tmdb:603', { house: A });
check('not your own', r.data.friends.length === 0);

// watch together
const room = (await ask('/v1/rooms', { method: 'POST', house: A, body: { title: 'Test Show', type: 'tv', season: 2, episode: 3, playing: true, position: 100 } })).data;
check('room made', /^[A-Z0-9]{6}$/.test(room.code) && room.host === true && room.state.position === 100);
r = await ask(`/v1/rooms/${room.code}`, { house: B });
check('room closed to non-members', r.status === 403);
r = await ask(`/v1/rooms/${room.code}/join`, { method: 'POST', house: B });
check('room joined', r.status === 200 && r.data.host === false && r.data.people.length === 2);
r = await ask(`/v1/rooms/${room.code}/state`, { method: 'PUT', house: B, body: { title: 'Test Show', type: 'tv', season: 2, episode: 3, playing: false, position: 250.5 } });
const rev = r.data.rev;
r = await ask(`/v1/rooms/${room.code}?rev=${room.rev}`, { house: A });
check('pause reaches the other house', r.data.state?.playing === false && r.data.state.position === 250.5 && r.data.state.by === 'Bob');
r = await ask(`/v1/rooms/${room.code}?rev=${rev}`, { house: A });
check('nothing new says so', r.data.same === true);

// one account on two computers, and sync
const lcode = (await ask('/v1/link/code', { method: 'POST', house: A })).data.code;
r = await ask('/v1/link/join', { method: 'POST', house: B, profile: 3, body: { code: lcode } });
check('second computer joined the account', r.status === 200 && r.data.account.id === helloA.account.id);
const t = Date.now();
r = await ask('/v1/sync', { method: 'PUT', house: A, body: { rows: [{ kind: 'progress', key: 'Show|tv|1|1', value: { at: 100 }, updated: t - 5000 }, { kind: 'entry', key: 'tmdb:1', value: { title: 'One' }, updated: t - 5000 }] } });
check('sync push', r.status === 200 && r.data.rev >= 1);
r = await ask('/v1/sync?since=0', { house: B, profile: 3 });
check('sync pull on the other computer', r.data.rows.length === 2, JSON.stringify(r.data.rows.map((x) => x.key)));
const since = r.data.rev;
await ask('/v1/sync', { method: 'PUT', house: B, profile: 3, body: { rows: [{ kind: 'progress', key: 'Show|tv|1|1', value: { at: 50 }, updated: t - 9000 }] } });
r = await ask('/v1/sync?since=0', { house: A });
check('an older change loses', r.data.rows.find((x) => x.key === 'Show|tv|1|1').value.at === 100);
await ask('/v1/sync', { method: 'PUT', house: B, profile: 3, body: { rows: [{ kind: 'progress', key: 'Show|tv|1|1', value: { at: 900 }, updated: t }] } });
r = await ask(`/v1/sync?since=${since}`, { house: A });
check('a newer change wins and is the only news', r.data.rows.length === 1 && r.data.rows[0].value.at === 900);
r = await ask('/v1/sync?since=0', { house: B, profile: 0 });
check("another account can't see it", r.data.rows.length === 0);

// reports
r = await ask('/v1/reports', { method: 'POST', house: A, body: { kind: 'stop', title: 'Test Show S2E3', body: { waited: 12 } } });
check('report sent', r.status === 200);
r = await ask('/v1/reports', { house: A });
check('reports closed without the owner key', r.status === 403);
r = await ask('/v1/reports', { admin: secrets.ADMIN_KEY });
const mine = r.data.reports?.find((x) => x.title === 'Test Show S2E3');
check('owner reads reports', Boolean(mine) && mine.houseName === 'Test A');
if (mine) await ask(`/v1/reports/${mine.id}`, { method: 'DELETE', admin: secrets.ADMIN_KEY });

// shared work
await ask('/v1/shared/skips', { method: 'PUT', house: A, body: { key: 'tmdb:1|1|1|2580', value: { intro: [10, 70] } } });
r = await ask('/v1/shared/skips?key=' + encodeURIComponent('tmdb:1|1|1|2580'), { house: B });
check('shared skip times', r.data.value?.intro?.[1] === 70);
r = await ask('/v1/shared/nope?key=x', { house: B });
check('unknown shared kind refused', r.status === 404);

// TV pairing
r = await ask('/v1/pair', { method: 'PUT', house: A, body: { name: 'Test A', addresses: ['http://192.168.1.20:4173', 'javascript:alert(1)'] } });
const pcode = r.data.code;
check('pairing code made', /^\d{6}$/.test(pcode));
r = await ask(`/v1/pair/${pcode}`);
check('TV finds the computer', r.data.addresses?.length === 1 && r.data.addresses[0] === 'http://192.168.1.20:4173');
r = await ask('/v1/pair/000000');
check('wrong pairing code', r.status === 404);

r = await ask('/v1/google/start', { method: 'POST', house: A });
check('Google sign-in off until set up', r.status === 404);
r = await ask('/v1/signout', { method: 'POST', house: B, profile: 3 });
check('legacy sign out cannot delete the account', r.status === 409);
const recovery = (await ask('/v1/link/recovery', { method: 'POST', house: A })).data.code;
check('recovery code works only for the account that made it', (await ask('/v1/signout', { method: 'POST', house: B, body: { recovery } })).status === 409);
r = await ask('/v1/signout', { method: 'POST', house: A, body: { recovery } });
check('sign out gives a fresh account', r.status === 200 && r.data.account.id !== helloA.account.id);
r = await ask('/v1/link/join', { method: 'POST', house: A, body: { code: recovery } });
check('recovery restores the original account', r.status === 200 && r.data.account.id === helloA.account.id);
r = await ask('/v1/friends', { house: A });
check('recovery preserves friendships', r.data.friends.some(friend => friend.id === helloB.account.id));
const countedUsage = (await ask('/v1/usage', { admin: secrets.ADMIN_KEY })).data;
const today = new Date().toISOString().slice(0, 10);
check('owner sees batched requests by feature', countedUsage.features?.[today]?.Connection >= 4 && countedUsage.features[today].Account >= 3);

// A comment, its reply and the card that reply puts on the other's Home; all of it goes with the account.
const comment = (await ask('/v1/comments', { method: 'POST', house: B, body: { tkey: 'tmdb:movie:1', body: 'First', title: 'A film', href: '/title/tmdb/movie%3A1' } })).data.id;
const reply = async (body) => (await ask('/v1/comments', { method: 'POST', house: A, body: { tkey: 'tmdb:movie:1', body, parentId: comment, title: 'A film', href: '/title/tmdb/movie%3A1' } })).data.id;
const cards = async () => (await ask('/v1/notifications', { house: B })).data.items.filter((one) => one.kind === 'reply').map((one) => one.note);
const taken = await reply('Taken back');
check('a reply puts a card on their Home', (await cards()).includes('Taken back'));
check('deleting it takes the card away too', (await ask(`/v1/comments/${taken}`, { method: 'DELETE', house: A })).status === 200 && !(await cards()).includes('Taken back'));
await reply('Still there');
await ask(`/v1/comments/${comment}/vote`, { method: 'POST', house: A });
await ask('/v1/games', { method: 'PUT', house: A, body: { bests: { 'freeze-day': 4 } } });
check('comment, vote and game best are there before deletion', (await cards()).includes('Still there') && (await ask('/v1/comments?tkey=tmdb:movie:1', { house: B })).data.comments.some((one) => one.votes === 1)
	&& (await ask('/v1/games', { house: B })).data.friends.length === 1);

const deletion = { account: helloA.account.id, confirmation: 'DELETE' };
check('delete requires explicit confirmation', (await ask('/v1/account/delete', { method: 'POST', house: A, body: { account: deletion.account } })).status === 400);
check("another profile cannot delete the account", (await ask('/v1/account/delete', { method: 'POST', house: B, body: deletion })).status === 409);
check('profile and sync data are still present after refusal', (await ask('/v1/sync?since=0', { house: A })).data.rows.length === 2);
check('picture saved before deletion', (await ask('/v1/me', { method: 'PUT', house: A, body: { avatar: 'data:image/png;base64,AAAA' } })).status === 200);
check('message saved before deletion', (await ask('/v1/messages', { method: 'POST', house: A, body: { to: helloB.account.id, text: 'Delete fixture' } })).status === 200);
check('a linked installation can delete the account', (await ask('/v1/account/delete', { method: 'POST', house: B, profile: 3, body: deletion })).status === 200);
check('delete removes friendships and messages', (await ask('/v1/friends', { house: B })).data.friends.length === 0
	&& !(await ask('/v1/messages', { house: B })).data.messages?.length);
const commentsLeft = (await ask('/v1/comments?tkey=tmdb:movie:1', { house: B })).data.comments;
check('delete removes comments, votes, cards and game bests', commentsLeft.length === 1 && commentsLeft[0].votes === 0 && !(await cards()).length && (await ask('/v1/games', { house: B })).data.friends.length === 0);
check('delete removes the picture', (await ask(`/v1/avatar/${helloA.account.id}`, { house: B })).status === 404);
check('delete closes hosted rooms', (await ask(`/v1/rooms/${room.code}`, { house: B })).status === 404);
const afterA = (await ask('/v1/hello', { method: 'POST', house: A })).data.account;
const afterB = (await ask('/v1/hello', { method: 'POST', house: B, profile: 3 })).data.account;
check('delete unlinks both installations and leaves other profiles alone', afterA.id !== deletion.account && afterB.id !== deletion.account && afterA.id !== afterB.id
	&& (await ask('/v1/hello', { method: 'POST', house: B })).data.account.id === helloB.account.id);
check('fresh account has no synced rows', (await ask('/v1/sync?since=0', { house: A })).data.rows.length === 0);
check('deleted account cannot be recovered by code', (await ask('/v1/link/join', { method: 'POST', house: A, body: { code: recovery } })).status === 404);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
if (failed) process.exitCode = 1;
