/**
 * What friends sent you: a title they recommend, one of their lists, a reply to your comment. And
 * who wants to be friends, until you've answered.
 * Home keeps them (HomeNotifications.svelte), the dot beside Home is lit while one is unread, and a
 * new one shows in the corner for a few seconds wherever you are (ChatOverlay.svelte), like a whisper.
 *
 * The meeting point says when there's a new one (chat.svelte.ts hears it); without that line they're
 * looked for every few minutes. Looked at once as Catalog opens, for the dot.
 */
export type Notice = {
	id: number;
	kind: 'recommend' | 'reply' | 'like' | 'list' | 'friend' | string;
	title: string;
	poster: string | null;
	href: string;
	note: string;
	at: number;
	seen: boolean;
	from: { id: string; name: string; avatar: number };
};

/** How long a new one stays in the corner: the same as a whisper. */
const SHOWN_FOR = 7000;

export const notices = $state({
	/** The newest few, for Home. */
	items: [] as Notice[],
	unread: 0,
	/** New ones in the corner, newest last. */
	shown: [] as Notice[]
});

/** The newest one this screen knows of: -1 until the first look, which has nothing new in it. */
let newest = -1;
let looking: Promise<void> | null = null;
let lastLook = 0;

/** "Ann sent you a list": what comes after the name. */
export const noticeSays = (notice: Notice) =>
	notice.kind === 'friend' ? 'wants to be friends'
		: notice.kind === 'list' ? 'sent you a list'
			: notice.kind === 'recommend' ? 'recommends'
				: notice.kind === 'like' ? 'liked your comment on'
					: 'replied to you on';

/** Looks now. `quiet` (Do not disturb): they're counted, with nothing in the corner. */
export function lookForNotices(quiet = false): Promise<void> {
	looking ??= (async () => {
		lastLook = Date.now();
		const answer = (await fetch('/api/notifications')
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null)) as { items?: Notice[]; unread?: number } | null;
		if (!answer) return;
		const items = answer.items ?? [];
		const fresh = newest < 0 || quiet ? [] : items.filter((one) => !one.seen && one.id > newest).reverse().slice(-3);
		newest = Math.max(newest, 0, ...items.map((one) => one.id));
		notices.items = items.slice(0, 8);
		notices.unread = answer.unread ?? 0;
		for (const one of fresh) {
			notices.shown = [...notices.shown, one].slice(-3);
			setTimeout(() => (notices.shown = notices.shown.filter((shown) => shown.id !== one.id)), SHOWN_FOR);
		}
	})().finally(() => (looking = null));
	return looking;
}

/** Looks when the last look is older than `ms`. */
export function lookForNoticesAfter(ms: number, quiet = false): void {
	if (Date.now() - lastLook >= ms) void lookForNotices(quiet);
}

/** Clear one of them, or (without an id) all: gone from Home here, and marked read at the meeting point. */
export async function noticeClear(id?: number): Promise<void> {
	const before = { items: notices.items, unread: notices.unread, shown: notices.shown };
	const ids = new Set(id ? [id] : notices.items.map((one) => one.id));
	const removedUnread = notices.items.filter((one) => ids.has(one.id) && !one.seen).length;
	notices.items = notices.items.filter((one) => !ids.has(one.id));
	notices.unread = id ? Math.max(0, notices.unread - removedUnread) : 0;
	notices.shown = notices.shown.filter((one) => !ids.has(one.id));
	const saved = await fetch('/api/notifications', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(id ? { clear: id } : { clear: true }),
		keepalive: true
	}).then((response) => response.ok).catch(() => false);
	if (!saved) {
		notices.items = before.items;
		notices.unread = before.unread;
		notices.shown = before.shown;
	}
}

/** Delete one for good at the meeting point (gone everywhere, including the Friends history). */
export async function noticeDelete(id: number, wasUnread = false): Promise<boolean> {
	const before = { items: notices.items, unread: notices.unread, shown: notices.shown };
	const target = notices.items.find((one) => one.id === id);
	const tookUnread = target ? !target.seen : wasUnread;
	notices.items = notices.items.filter((one) => one.id !== id);
	notices.unread = Math.max(0, notices.unread - (tookUnread ? 1 : 0));
	notices.shown = notices.shown.filter((one) => one.id !== id);
	const saved = await fetch('/api/notifications', {
		method: 'DELETE',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ id }),
		keepalive: true
	}).then((response) => response.ok).catch(() => false);
	if (!saved) {
		notices.items = before.items;
		notices.unread = before.unread;
		notices.shown = before.shown;
	}
	return saved;
}

/** Read: one of them, or (without an id) all. `wasUnread` says a row outside Home's newest few wasn't read yet. */
export async function noticeRead(id?: number, wasUnread = false): Promise<boolean> {
	const before = { items: notices.items, unread: notices.unread, shown: notices.shown };
	const target = id ? notices.items.find((one) => one.id === id) : undefined;
	const tookUnread = id ? (target ? !target.seen : wasUnread) : true;
	notices.items = notices.items.map((one) => (!id || one.id === id ? { ...one, seen: true } : one));
	notices.unread = id ? Math.max(0, notices.unread - (tookUnread ? 1 : 0)) : 0;
	notices.shown = id ? notices.shown.filter((one) => one.id !== id) : [];
	const saved = await fetch('/api/notifications', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(id ? { id } : {}),
		// (Often pressed on the way to another page.)
		keepalive: true
	}).then((response) => response.ok).catch(() => false);
	if (!saved) {
		notices.items = before.items;
		notices.unread = before.unread;
		notices.shown = before.shown;
	}
	return saved;
}
