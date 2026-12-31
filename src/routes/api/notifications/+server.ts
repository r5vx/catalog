import { error, json } from '@sveltejs/kit';
import { withNicknames } from '$lib/server/friendNicknames';
import { cloud, onlineConnected } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { getOrderCache, saveOrderCache } from '$lib/server/db/queries';
import { contentVisibility } from '$lib/server/contentVisibility';
import { hiddenFriendItem, mapLimit, visibleFriendItems } from '$lib/server/friendVisibility';
import type { RequestHandler } from './$types';

/**
 * What friends sent this person: recommendations, lists (`?lists=1`: this Catalog can open them),
 * requests to be friends (`?friends=1`, the same way) and replies to their comments. A
 * recommendation's or reply's link and picture are written by whoever sent it (any Catalog user can
 * reply to a comment), so only a page inside Catalog is kept as the link ("javascript:" or another
 * site would run or open from Home), and only an https picture.
 *
 * Cleared notifications are kept by profile in this computer's library (up to the last 200 ids), so
 * they leave Home on this computer and its phones/TVs as soon as they are cleared; the meeting point
 * still keeps the original rows, and they are marked read there too.
 * `?all=1` ignores the cleared list and marks each row with `cleared`, for the Friends page's
 * notification history. DELETE permanently removes one notification at the meeting point.
 *
 * No answer is an error, not an empty list: the page keeps showing what it has.
 */
const insideCatalog = (href: unknown): string => (typeof href === 'string' && /^\/(?![/\\])/.test(href) && !/[\\\s]/.test(href) ? href : '');
const httpsPicture = (src: unknown): string | null => (typeof src === 'string' && /^https:\/\/[^\s"'<>]+$/.test(src) ? src : null);
const clearedKey = (profile: number) => `notifications-cleared|${profile}`;
const clearedIds = (profile: number): number[] => {
	const held = getOrderCache(clearedKey(profile))?.value;
	return Array.isArray(held) ? held.filter((id): id is number => Number.isInteger(id) && id > 0) : [];
};
function rememberCleared(profile: number, ids: number[]): void {
	if (!ids.length) return;
	saveOrderCache(clearedKey(profile), [...new Set([...clearedIds(profile), ...ids])].slice(-200), Date.now());
}

export const GET: RequestHandler = async ({ url }) => {
	if (!onlineConnected()) return json({ items: [], unread: 0 });
	const all = url.searchParams.get('all') === '1';
	const profile = currentProfile();
	const res = await cloud<{ items: Record<string, unknown>[]; unread: number }>('/v1/notifications?lists=1&friends=1', { profile, timeout: 5_000 });
	if (!res.data) error(503, res.error);
	const cleared = new Set(clearedIds(profile));
	const listed = Array.isArray(res.data.items) ? res.data.items : [];
	const visible = all ? listed : listed.filter((item) => !cleared.has(Number(item.id)));
	const visibility = contentVisibility();
	// A friend's recommendation of a hidden anime/manga (or a reply on one) stays out of Home.
	// (Asked together: one at a time, a slow TMDB held up the whole list by two seconds a title.)
	const checked = await mapLimit(visible, 8, async (item): Promise<Record<string, unknown> | null> => {
		const tkey = typeof item.tkey === 'string' ? item.tkey : '';
		if (visibility.hideAnime || visibility.hideManga) {
			if (tkey && (await hiddenFriendItem({ key: tkey }, visibility))) return null;
		}
		let poster = httpsPicture(item.poster);
		// A sent list's card uses its first poster: show the first one that isn't hidden instead.
		const listId = item.kind === 'list' && tkey.startsWith('list:') ? tkey.slice(5) : '';
		const fromId = typeof (item.from as { id?: unknown } | undefined)?.id === 'string' ? ((item.from as { id: string }).id) : '';
		if ((visibility.hideAnime || visibility.hideManga) && /^[a-z0-9]{8,24}$/.test(listId) && fromId) {
			const answer = await cloud<{ items?: { key?: string; type?: string; poster?: string }[] }>(`/v1/people/${fromId}/lists/${listId}`, { profile, timeout: 4_000 }).catch(() => null);
			const items = answer?.ok ? answer.data?.items : null;
			if (Array.isArray(items)) {
				const shown = await visibleFriendItems(items, visibility);
				poster = shown.map((one) => one.poster ?? '').find((one) => /^https:\/\//.test(one)) ?? null;
			}
		}
		return { ...item, href: insideCatalog(item.href), poster, ...(all ? { cleared: cleared.has(Number(item.id)) } : {}) };
	});
	const items = checked.filter((item): item is Record<string, unknown> => item !== null);
	return json(withNicknames(profile, { ...res.data, items, unread: items.filter((item) => !item.seen).length }));
};

/** Permanently delete one notification at the meeting point (gone on every computer). */
export const DELETE: RequestHandler = async ({ request }) => {
	if (!onlineConnected()) return json({ error: "This Catalog isn't online yet" }, { status: 503 });
	const body = (await request.json().catch(() => ({}))) as { id?: number };
	const id = Number(body.id);
	if (!Number.isInteger(id) || id <= 0) return json({ error: 'Missing id' }, { status: 400 });
	const profile = currentProfile();
	const res = await cloud(`/v1/notifications/${id}`, { method: 'DELETE', profile });
	if (!res.ok) return json({ error: res.error }, { status: res.status || 502 });
	return json(res.data ?? { ok: true });
};

export const POST: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const body = (await request.json().catch(() => ({}))) as { id?: number; clear?: boolean | number };
	if (body.clear === true || typeof body.clear === 'number') {
		const all = body.clear === true;
		const id = typeof body.clear === 'number' ? Number(body.clear) : 0;
		if (!all && (!Number.isInteger(id) || id <= 0)) return json({ ok: true });
		let ids: number[] = [id];
		if (all) {
			const listed = await cloud<{ items?: Record<string, unknown>[] }>('/v1/notifications?lists=1&friends=1', { profile, timeout: 5_000 });
			if (!listed.data) error(503, listed.error);
			ids = (listed.data.items ?? []).map((item) => Number(item.id)).filter((one) => Number.isInteger(one) && one > 0);
		}
		// Mark them read at the meeting point too, so the badge and the dot clear everywhere.
		const read = await cloud('/v1/notifications/read', { method: 'POST', profile, body: all ? {} : { id } });
		if (!read.ok) error(503, read.error);
		rememberCleared(profile, ids);
		return json({ ok: true, cleared: ids });
	}
	const res = await cloud('/v1/notifications/read', { method: 'POST', profile, body });
	if (!res.ok) error(503, res.error);
	return json({ ok: true });
};
