import { error, json } from '@sveltejs/kit';
import { withNicknames } from '$lib/server/friendNicknames';
import { cloud, onlineConnected } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * What friends sent this person: recommendations, lists (`?lists=1`: this Catalog can open them),
 * requests to be friends (`?friends=1`, the same way) and replies to their comments. A
 * recommendation's or reply's link and picture are written by whoever sent it (any Catalog user can
 * reply to a comment), so only a page inside Catalog is kept as the link ("javascript:" or another
 * site would run or open from Home), and only an https picture.
 *
 * No answer is an error, not an empty list: the page keeps showing what it has.
 */
const insideCatalog = (href: unknown): string => (typeof href === 'string' && /^\/(?![/\\])/.test(href) && !/[\\\s]/.test(href) ? href : '');
const httpsPicture = (src: unknown): string | null => (typeof src === 'string' && /^https:\/\/[^\s"'<>]+$/.test(src) ? src : null);

export const GET: RequestHandler = async () => {
	if (!onlineConnected()) return json({ items: [], unread: 0 });
	const profile = currentProfile();
	const res = await cloud<{ items: Record<string, unknown>[]; unread: number }>('/v1/notifications?lists=1&friends=1', { profile, timeout: 5_000 });
	if (!res.data) error(503, res.error);
	const items = (Array.isArray(res.data.items) ? res.data.items : []).map((item) => ({ ...item, href: insideCatalog(item.href), poster: httpsPicture(item.poster) }));
	return json(withNicknames(profile, { ...res.data, items }));
};

export const POST: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const body = (await request.json().catch(() => ({}))) as { id?: number };
	const res = await cloud('/v1/notifications/read', { method: 'POST', profile, body });
	if (!res.ok) error(503, res.error);
	return json({ ok: true });
};
