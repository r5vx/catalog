import { json } from '@sveltejs/kit';
import { cloud, onlineConnected } from '$lib/server/online';
import { db } from '$lib/server/db';
import { currentProfile } from '$lib/server/profile';
import { listProfiles } from '$lib/server/db/queries';
import type { RequestHandler } from './$types';

/*
 * Comments under a title or a chapter (CommentsSection.svelte). Online they're the friends server's, for everyone who
 * uses Catalog. Those written while this Catalog isn't online stay on this computer (`local_comments`), and their numbers
 * are below zero for the page, so a vote or a deletion never lands on the other kind's comment with the same number.
 *
 * What the friends server refuses, or doesn't answer, is said: it isn't kept here as if it were posted.
 */

/** The ones on this computer. */
function keptHere(tkey: string, newest: boolean) {
	const profile = currentProfile();
	const rows = db.prepare(`
		SELECT c.*, (SELECT count(*) FROM local_comment_votes v WHERE v.comment_id = c.id) AS votes,
			EXISTS (SELECT 1 FROM local_comment_votes v WHERE v.comment_id = c.id AND v.profile = ?) AS voted
		FROM local_comments c WHERE c.tkey = ? AND c.deleted = 0
		ORDER BY ${newest ? '' : 'votes DESC,'} c.at DESC LIMIT 200
	`).all(profile, tkey);
	return rows.map((row) => ({
		id: -Number(row.id),
		parentId: row.parent_id ? -Number(row.parent_id) : null,
		account: `local:${row.profile}`,
		// ('': "You".)
		name: row.profile === profile ? '' : String(row.name),
		avatar: 0,
		nameStyle: null,
		body: String(row.body),
		rating: row.rating,
		spoiler: Boolean(row.spoiler),
		at: Number(row.at),
		votes: Number(row.votes),
		voted: Boolean(row.voted),
		mine: row.profile === profile
	}));
}

const refused = ({ error, status }: { error: string; status: number }) => json({ error }, { status: status || 502 });

/** `?tkey=&sort=top|new`; `problem`: why there's nothing from the friends server. */
export const GET: RequestHandler = async ({ url }) => {
	const tkey = (url.searchParams.get('tkey') ?? '').trim().slice(0, 180);
	const newest = url.searchParams.get('sort') === 'new';
	if (!tkey) return json({ comments: [] });
	const here = keptHere(tkey, newest);
	if (!onlineConnected()) return json({ comments: here });
	const answer = await cloud<{ comments?: unknown[] }>(`/v1/comments?tkey=${encodeURIComponent(tkey)}&sort=${newest ? 'new' : 'top'}`, { profile: currentProfile(), timeout: 6_000 });
	return json({ comments: [...here, ...(answer.data?.comments ?? [])], ...(answer.ok ? {} : { problem: answer.error }) });
};

export const POST: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const sent = (await request.json().catch(() => ({}))) as {
		tkey?: string; body?: string; parentId?: number | null; rating?: number | null; spoiler?: boolean; title?: string; poster?: string; href?: string;
	};
	const tkey = (sent.tkey ?? '').trim().slice(0, 180);
	const body = (sent.body ?? '').trim().slice(0, 1200);
	if (!tkey || !body) return json({ error: 'Write a comment first' }, { status: 400 });
	const parent = Number(sent.parentId) || 0;
	if (onlineConnected() && parent >= 0) {
		const answer = await cloud('/v1/comments', { method: 'POST', profile, body: { ...sent, tkey, body } });
		return answer.ok ? json({ ok: true }) : refused(answer);
	}
	const name = listProfiles().find((one) => one.id === profile)?.name ?? '';
	db.prepare('INSERT INTO local_comments (tkey, parent_id, profile, name, body, rating, spoiler, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
		.run(tkey, parent ? -parent : null, profile, name, body, Number(sent.rating) || null, sent.spoiler ? 1 : 0, Date.now());
	return json({ ok: true });
};

/** A vote, or taking it back: { id, title?, poster?, href? } → { voted, votes }. */
export const PATCH: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const sent = (await request.json().catch(() => ({}))) as { id?: number; title?: string; poster?: string; href?: string };
	const id = Number(sent.id);
	if (!Number.isInteger(id) || !id) return new Response(null, { status: 400 });
	if (id > 0) {
		const context = {
			title: typeof sent.title === 'string' ? sent.title.slice(0, 160) : '',
			poster: typeof sent.poster === 'string' ? sent.poster.slice(0, 300) : '',
			href: typeof sent.href === 'string' ? sent.href.slice(0, 300) : ''
		};
		const answer = await cloud(`/v1/comments/${id}/vote`, { method: 'POST', profile, body: context });
		return answer.ok ? json(answer.data) : refused(answer);
	}
	const taken = db.prepare('DELETE FROM local_comment_votes WHERE comment_id = ? AND profile = ?').run(-id, profile).changes > 0;
	if (!taken) db.prepare('INSERT INTO local_comment_votes (comment_id, profile) VALUES (?, ?)').run(-id, profile);
	const { votes } = db.prepare('SELECT count(*) AS votes FROM local_comment_votes WHERE comment_id = ?').get(-id) as { votes: number };
	return json({ voted: !taken, votes });
};

/** One's own: `?id=`. */
export const DELETE: RequestHandler = async ({ url }) => {
	const profile = currentProfile();
	const id = Number(url.searchParams.get('id'));
	if (!Number.isInteger(id) || !id) return new Response(null, { status: 400 });
	if (id > 0) {
		const answer = await cloud(`/v1/comments/${id}`, { method: 'DELETE', profile });
		return answer.ok ? json({ ok: true }) : refused(answer);
	}
	if (db.prepare('DELETE FROM local_comments WHERE id = ? AND profile = ?').run(-id, profile).changes) {
		db.prepare('DELETE FROM local_comment_votes WHERE comment_id = ?').run(-id);
	}
	return json({ ok: true });
};
