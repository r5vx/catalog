/**
 * Your own lists and the meeting point. myLists.ts keeps them; this only sends and takes them.
 *
 * - The ones friends can see go there whole (`shareLists`), where only friends can open them. Made
 *   private, deleted, or with "Show friends what I'm watching" off, they're taken back a moment later,
 *   or as soon as the server can be reached again. Titles hidden from friends are left out.
 * - One can also be sent to a friend or two (`sendList`), private or not: only they can open it then,
 *   and it's kept up to date for them until it's taken back. The server says whom each was sent to, so
 *   nothing about it is kept here.
 * - Every list is kept in step between one person's computers while the profile's sync is on
 *   (`syncLists`): one synced row each, kind "list", the later change wins. Taking them asks the
 *   server nothing extra: they come along with watch progress (online.ts `syncNow`).
 *
 * Needs a meeting point that knows lists (`lists: 1` in /v1/info); with an older one nothing is sent.
 */
import { createHash } from 'node:crypto';
import { listProfiles } from './db/queries';
import { packList, takeListRow, wholeLists, type WholeList } from './myLists';
import { cloud, isHiddenFromFriends, onlineConnected, onlineServerInfo, onlineSwitches, syncProfiles, whileInUse } from './online';
import { readSettings, updateSettings } from './settings';
import type { ListCardInfo, ListTitle } from '$lib/lists';

/** The profiles with something to send, tried again every couple of minutes until it has gone. */
const waiting = new Set<number>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const busy = new Set<number>();

/** One of this profile's lists changed: the server hears about it in a moment (a few quick changes go together). */
export function listsSoon(profile: number, after = 900): void {
	waiting.add(profile);
	if (!onlineConnected()) return;
	clearTimeout(timers.get(profile));
	const timer = setTimeout(() => {
		timers.delete(profile);
		void sendLists(profile);
	}, after);
	timer.unref?.();
	timers.set(profile, timer);
}

/** The same for everyone on this computer (the sharing switch was turned on or off). */
export function allListsSoon(): void {
	for (const { id } of listProfiles()) listsSoon(id);
}

async function sendLists(profile: number): Promise<void> {
	if (busy.has(profile)) return listsSoon(profile, 2000);
	if (!onlineConnected()) return;
	busy.add(profile);
	waiting.delete(profile);
	try {
		if ((await onlineServerInfo())?.lists !== 1) {
			// (An older meeting point: looked at again later. The answer is kept an hour, so this costs nothing.)
			waiting.add(profile);
			return;
		}
		const synced = await syncLists(profile);
		const shared = await shareLists(profile);
		if (!synced || !shared) waiting.add(profile);
	} catch {
		waiting.add(profile);
	} finally {
		busy.delete(profile);
	}
}

/* ------------------------------------------------------------ for friends */

/** `open`: every friend sees it; otherwise only the ones it was sent to. */
type ForFriends = { id: string; name: string; about: string; ranked: boolean; open: boolean; rev: string; items: ListTitle[] };
/** What the server has of this person's lists, and whom each was sent to. */
type There = { id: string; rev: string; open?: boolean; guests?: { id: string; at: number }[] };

/** How many friends each list was sent to, as the server last said (looked at for every list soon after starting). */
const sent = new Map<string, number>();
export const sentTo = (id: string): number => sent.get(id) ?? 0;
const noteSent = (lists: There[]) => lists.forEach((l) => sent.set(l.id, l.guests?.length ?? 0));

/** Every friend may see this one: it's shared, and so is what's watched (Settings → Online). */
const isOpen = (list: WholeList) => list.shared && onlineSwitches().share;

/** A list as friends get it: without titles hidden from them, and only posters they can load. `rev` changes with what's in it. */
function forFriends(profile: number, list: WholeList): ForFriends {
	const items = list.titles
		.filter((t) => !isHiddenFromFriends(profile, { title: t.title, key: t.key }))
		.map((t) => ({ ...t, poster: t.poster.startsWith('https://') ? t.poster : '' }));
	const out = { id: list.id, name: list.name, about: list.about, ranked: list.ranked, open: isOpen(list), items };
	return { ...out, rev: createHash('sha1').update(JSON.stringify(out)).digest('hex').slice(0, 16) };
}

/** Sends this profile's lists that a friend can see and the server doesn't have as they are now, and takes back the rest. False: try again later. */
async function shareLists(profile: number): Promise<boolean> {
	const here = wholeLists(profile);
	if (!here.length) return true;
	const answer = await cloud<{ lists: There[] }>('/v1/lists/mine', { profile });
	if (!answer.ok || !answer.data) return false;
	noteSent(answer.data.lists);
	const there = new Map(answer.data.lists.map((l) => [l.id, l]));
	// (An empty one is nothing to show: it goes once it has a title.)
	const seen = here.filter((l) => !l.deleted && (isOpen(l) || there.get(l.id)?.guests?.length)).map((l) => forFriends(profile, l)).filter((l) => l.items.length);
	const seenIds = new Set(seen.map((l) => l.id));
	// (One the server has that isn't here at all came from the person's other computer, and stays.)
	// (The server takes 90 removals and 20 lists in one PUT: send removals in chunks too, or taking
	// back more than 90 lists at once leaves the rest online.)
	const remove = here.filter((l) => there.has(l.id) && !seenIds.has(l.id)).map((l) => l.id);
	const send = seen.filter((l) => there.get(l.id)?.rev !== l.rev);
	while (remove.length || send.length) {
		const part: ForFriends[] = [];
		for (let size = 0; send.length && part.length < 20 && size < 500_000; ) {
			const next = send.shift()!;
			part.push(next);
			size += JSON.stringify(next).length;
		}
		const gone = remove.splice(0, 90);
		const sent = await cloud('/v1/lists', { method: 'PUT', profile, body: { lists: part, ...(gone.length ? { remove: gone } : {}) }, timeout: 30_000 });
		if (!sent.ok) return false;
	}
	return true;
}

/** Whom a list was sent to, the first one first. Null when the server couldn't be asked, or doesn't know lists yet. */
export async function listGuests(profile: number, id: string): Promise<{ id: string; at: number }[] | null> {
	if ((await onlineServerInfo())?.lists !== 1) return null;
	const answer = await cloud<{ lists: There[] }>('/v1/lists/mine', { profile });
	if (!answer.ok || !answer.data) return null;
	noteSent(answer.data.lists);
	return answer.data.lists.find((l) => l.id === id)?.guests ?? [];
}

/** Sends a list to friends by name, as it is now: each gets a card on their Home, and can open it whether it's shared with everyone or not. */
export async function sendList(profile: number, id: string, to: string[], note: string) {
	const list = wholeLists(profile).find((l) => l.id === id && !l.deleted);
	if (!list) return { ok: false, status: 404, data: null, error: 'No such list' };
	const whole = forFriends(profile, list);
	if (!whole.items.length) return { ok: false, status: 400, data: null, error: 'Add a title to it first.' };
	const answer = await cloud<{ sent: string[]; guests: number }>('/v1/lists/send', { method: 'POST', profile, body: { list: whole, to, note }, timeout: 30_000 });
	if (answer.data) sent.set(id, answer.data.guests);
	return answer;
}

/** Takes a list back from a friend it was sent to (they still see it when every friend can). */
export async function takeListBack(profile: number, id: string, friend: string) {
	const answer = await cloud<{ guests: number }>(`/v1/lists/${id}/guests/${friend}`, { method: 'DELETE', profile });
	if (answer.data) sent.set(id, answer.data.guests);
	// (The last one: a private list then leaves the server.)
	if (answer.ok) listsSoon(profile);
	return answer;
}

/** A friend's list, as its page shows it: one open to every friend, or one they sent here. */
export async function friendList(profile: number, account: string, id: string) {
	return cloud<{ list: ListCardInfo; items: ListTitle[] }>(`/v1/people/${account}/lists/${id}`, { profile });
}

/* ------------------------------------------------------------ deleted profiles */

/** Deleted profiles whose shared lists still need taking off the server (ids, kept in settings until done). */
function withdrawQueue(): number[] {
	try {
		const list = JSON.parse(readSettings().onlineListWithdraw ?? '[]');
		return Array.isArray(list) ? list.filter((id) => Number.isInteger(id)) : [];
	} catch {
		return [];
	}
}

function setWithdrawQueue(ids: number[]): void {
	updateSettings({ onlineListWithdraw: ids.length ? JSON.stringify(ids) : undefined });
}

function forgetListState(profile: number): void {
	const all = state();
	if (!all[String(profile)]) return;
	delete all[String(profile)];
	updateSettings({ onlineListState: JSON.stringify(all) });
}

const withdrawing = new Set<number>();

/**
 * Takes every list of a profile that was deleted here off the server (friends lose its cards, and
 * nothing of it is left for the house's account there). Queued in settings when the server can't
 * be reached, and retried until it has gone.
 */
export async function withdrawLists(profile: number): Promise<boolean> {
	if (!Number.isInteger(profile) || profile === 0) return true;
	if (!withdrawQueue().includes(profile)) setWithdrawQueue([...withdrawQueue(), profile]);
	if (withdrawing.has(profile) || !onlineConnected()) return false;
	withdrawing.add(profile);
	let done = false;
	try {
		const info = await onlineServerInfo();
		if (!info) return false;
		if (info.lists !== 1) {
			done = true;
			return true;
		}
		for (let round = 0; round < 50; round++) {
			const answer = await cloud<{ lists: There[] }>('/v1/lists/mine', { profile, timeout: 30_000 });
			if (!answer.ok || !answer.data) return false;
			const ids = answer.data.lists.map((l) => l.id);
			if (!ids.length) {
				done = true;
				break;
			}
			for (let i = 0; i < ids.length; i += 90) {
				const remove = ids.slice(i, i + 90);
				const put = await cloud('/v1/lists', { method: 'PUT', profile, body: { lists: [], remove }, timeout: 30_000 });
				if (!put.ok) return false;
				for (const id of remove) sent.delete(id);
			}
		}
		return done;
	} finally {
		withdrawing.delete(profile);
		if (done) {
			setWithdrawQueue(withdrawQueue().filter((id) => id !== profile));
			forgetListState(profile);
		}
	}
}

/* ------------------------------------------------------------ between one person's computers */

type State = Record<string, { pushed: number }>;

function state(): State {
	try {
		return JSON.parse(readSettings().onlineListState ?? '{}') as State;
	} catch {
		return {};
	}
}

type SyncRow = { kind: string; key: string; value: unknown; updated: number };

/** Sends the lists changed here since last time. The first time, takes everything there first. False: try again later. */
async function syncLists(profile: number): Promise<boolean> {
	if (!syncProfiles().includes(profile)) return true;
	let pushed = state()[String(profile)]?.pushed ?? -1;
	if (pushed < 0) {
		// (The progress sync may have gone past these rows already, with a Catalog from before lists.)
		for (let rev = 0, page = 0; page < 20; page++) {
			const answer = await cloud<{ rows: SyncRow[]; rev: number; more: boolean }>(`/v1/sync?since=${rev}&kind=list`, { profile, timeout: 30_000 });
			if (!answer.ok || !answer.data) return false;
			for (const row of answer.data.rows) takeListRow(profile, row);
			rev = answer.data.rev;
			if (!answer.data.more) break;
		}
		pushed = 0;
	}
	const changed = wholeLists(profile, pushed);
	let ok = true;
	while (changed.length && ok) {
		const rows: SyncRow[] = [];
		for (let size = 0; changed.length && rows.length < 100 && size < 500_000; ) {
			const list = changed.shift()!;
			const value = packList(list);
			rows.push({ kind: 'list', key: list.id, value, updated: list.updated });
			size += JSON.stringify(value).length;
		}
		ok = (await cloud('/v1/sync', { method: 'PUT', profile, body: { rows }, timeout: 30_000 })).ok;
		if (ok) pushed = rows[rows.length - 1].updated;
	}
	updateSettings({ onlineListState: JSON.stringify({ ...state(), [String(profile)]: { pushed } }) });
	return ok;
}

/* ------------------------------------------------------------ in the background */

let started = false;

/** Soon after starting, every profile's lists are looked over once; after that, only what couldn't be sent. */
export function startListsOnline(): void {
	if (started) return;
	started = true;
	for (const { id } of listProfiles()) waiting.add(id);
	whileInUse(() => {
		for (const profile of withdrawQueue()) if (!withdrawing.has(profile)) void withdrawLists(profile);
		for (const profile of [...waiting]) void sendLists(profile);
	}, 2 * 60_000, 25_000);
}
