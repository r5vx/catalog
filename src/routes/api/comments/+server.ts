import { json } from '@sveltejs/kit';
import { cloud } from '$lib/server/online';
import { db } from '$lib/server/db';
import { currentProfile } from '$lib/server/profile';
import { readSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';
import { plainWriting } from '$lib/server/plainWriting';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const ANILIST = 'https://graphql.anilist.co';

let localReady = false;
function ensureLocal() {
	if (localReady) return;
	db.exec(`
		CREATE TABLE IF NOT EXISTS local_comments (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			tkey TEXT NOT NULL,
			parent_id INTEGER,
			profile INTEGER NOT NULL DEFAULT 0,
			name TEXT NOT NULL,
			body TEXT NOT NULL,
			rating REAL,
			spoiler INTEGER NOT NULL DEFAULT 0,
			at INTEGER NOT NULL,
			deleted INTEGER NOT NULL DEFAULT 0
		);
		CREATE INDEX IF NOT EXISTS local_comments_tkey ON local_comments (tkey, at DESC);
		CREATE TABLE IF NOT EXISTS local_comment_votes (
			comment_id INTEGER NOT NULL,
			profile INTEGER NOT NULL,
			PRIMARY KEY (comment_id, profile)
		);
	`);
	localReady = true;
}

export interface ExternalComment {
	id: string;
	author: string;
	avatar?: string | null;
	rating?: number | null;
	body: string;
	at: number;
	source: string;
	url?: string;
}

const externalCache = new Map<string, { at: number; data: ExternalComment[] }>();
const EXT_CACHE_TTL = 30 * 60_000;

async function fetchImdbReviews(imdbId: string, title = ''): Promise<ExternalComment[]> {
	try {
		const isDirect = /^tt\d+$/.test(imdbId);
		if (!isDirect && !title) return [];
		const body = isDirect
			? {
				query: `query($id:ID!){title(id:$id){reviews(first:25){edges{node{id author{nickName} authorRating submissionDate summary{originalText} text{originalText{plainText}}}}}}}`,
				variables: { id: imdbId }
			}
			: {
				query: `query($q:String!){mainSearch(first:1,options:{searchTerm:$q,type:TITLE}){edges{node{entity{... on Title{id reviews(first:25){edges{node{id author{nickName} authorRating submissionDate summary{originalText} text{originalText{plainText}}}}}}}}}}}`,
				variables: { q: title }
			};
		const res = await fetch('https://caching.graphql.imdb.com/', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
				'x-imdb-client-name': 'imdb-web-next'
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(4_000)
		});
		if (!res.ok) return [];
		type Edge = {
			node?: {
				id?: string;
				author?: { nickName?: string };
				authorRating?: number;
				submissionDate?: string;
				summary?: { originalText?: string };
				text?: { originalText?: { plainText?: string } };
			};
		};
		const data = (await res.json()) as {
			data?: {
				title?: { reviews?: { edges?: Edge[] } };
				mainSearch?: { edges?: { node?: { entity?: { id?: string; reviews?: { edges?: Edge[] } } } }[] };
			};
		};
		const resolvedId = isDirect ? imdbId : (data.data?.mainSearch?.edges?.[0]?.node?.entity?.id ?? '');
		const edges = isDirect
			? (data.data?.title?.reviews?.edges ?? [])
			: (data.data?.mainSearch?.edges?.[0]?.node?.entity?.reviews?.edges ?? []);
		const out: ExternalComment[] = [];
		for (const edge of edges) {
			const r = edge.node;
			if (!r) continue;
			const headline = r.summary?.originalText?.trim() ?? '';
			const content = r.text?.originalText?.plainText?.trim() ?? '';
			const bodyText = headline && content ? `${headline}\n\n${content}` : (content || headline);
			if (!bodyText) continue;
			out.push({
				id: `imdb:${r.id ?? out.length}`,
				author: r.author?.nickName || 'IMDb user',
				avatar: null,
				rating: typeof r.authorRating === 'number' && r.authorRating >= 1 && r.authorRating <= 10 ? r.authorRating : null,
				body: bodyText.slice(0, 1800),
				at: r.submissionDate ? Date.parse(r.submissionDate) || Date.now() : Date.now(),
				source: 'IMDb',
				url: r.id ? `https://www.imdb.com/review/${r.id}/` : (resolvedId ? `https://www.imdb.com/title/${resolvedId}/reviews/` : undefined)
			});
		}
		return out;
	} catch {
		return [];
	}
}

async function fetchTmdbReviews(kind: 'movie' | 'tv', id: string, title = ''): Promise<ExternalComment[]> {
	const key = readSettings().tmdbApiKey || process.env.TMDB_API_KEY || '';
	const numId = id.replace(/^(?:movie|tv):/i, '').trim();
	const tmdbTask = (async (): Promise<ExternalComment[]> => {
		const list: ExternalComment[] = [];
		if (!key || !/^\d+$/.test(numId)) return list;
		const seen = new Set<string>();
		for (let page = 1; page <= 2; page++) {
			try {
				const res = await fetch(`${TMDB_BASE}/${kind}/${numId}/reviews?api_key=${encodeURIComponent(key)}&language=en-US&page=${page}`, {
					signal: AbortSignal.timeout(3_500)
				});
				if (!res.ok) break;
				const data = (await res.json()) as {
					total_pages?: number;
					results?: {
						id: string;
						author: string;
						author_details?: { username?: string; avatar_path?: string | null; rating?: number | null };
						content: string;
						created_at: string;
						url?: string;
					}[];
				};
				for (const r of data.results ?? []) {
					if (seen.has(r.id)) continue;
					seen.add(r.id);
					const av = r.author_details?.avatar_path;
					const avatar = av
						? (av.startsWith('/http') ? av.slice(1) : `https://image.tmdb.org/t/p/w92${av}`)
						: null;
					const rawRating = r.author_details?.rating;
					list.push({
						id: `tmdb:${r.id}`,
						author: r.author || r.author_details?.username || 'TMDB user',
						avatar,
						rating: typeof rawRating === 'number' && rawRating >= 1 && rawRating <= 10 ? rawRating : null,
						body: r.content.slice(0, 2000),
						at: Date.parse(r.created_at) || Date.now(),
						source: 'TMDB',
						url: r.url
					});
				}
				if (page >= (data.total_pages ?? 1)) break;
			} catch {
				break;
			}
		}
		return list;
	})();

	const imdbTask = (async (): Promise<ExternalComment[]> => {
		let imdbId = '';
		if (key && /^\d+$/.test(numId)) {
			const ext = await fetch(`${TMDB_BASE}/${kind}/${numId}/external_ids?api_key=${encodeURIComponent(key)}`, {
				signal: AbortSignal.timeout(2_500)
			})
				.then((r) => (r.ok ? (r.json() as Promise<{ imdb_id?: string | null }>) : null))
				.catch(() => null);
			imdbId = ext?.imdb_id ?? '';
		}
		// If TMDB has no imdb_id yet (e.g. newer releases like Clayface), search IMDb directly by title
		const direct = imdbId ? await fetchImdbReviews(imdbId) : [];
		if (direct.length) return direct;
		return title ? fetchImdbReviews('', title) : [];
	})();

	const [tmdb, imdb] = await Promise.all([tmdbTask, imdbTask]);
	const out: ExternalComment[] = [];
	const maxLen = Math.max(tmdb.length, imdb.length);
	for (let i = 0; i < maxLen; i++) {
		if (imdb[i]) out.push(imdb[i]);
		if (tmdb[i]) out.push(tmdb[i]);
	}
	if (!out.length && title && kind === 'tv') {
		try {
			const sRes = await fetch(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(title)}&limit=1`, {
				signal: AbortSignal.timeout(6_000)
			});
			if (sRes.ok) {
				const sj = (await sRes.json()) as { data?: { mal_id?: number }[] };
				const malId = sj.data?.[0]?.mal_id;
				if (malId) {
					const rRes = await fetch(`https://api.jikan.moe/v4/anime/${malId}/reviews?limit=10`, {
						signal: AbortSignal.timeout(6_000)
					});
					if (rRes.ok) {
						const rj = (await rRes.json()) as {
							data?: { mal_id: number; review: string; score?: number; date?: string; url?: string; user?: { username?: string; images?: { jpg?: { image_url?: string } } } }[];
						};
						for (const r of (rj.data ?? []).slice(0, 10)) {
							if (!r.review?.trim()) continue;
							out.push({
								id: `mal-a:${r.mal_id}`,
								author: r.user?.username || 'MAL user',
								avatar: r.user?.images?.jpg?.image_url ?? null,
								rating: typeof r.score === 'number' ? r.score : null,
								body: r.review.trim().slice(0, 1800),
								at: r.date ? Date.parse(r.date) || Date.now() : Date.now(),
								source: 'MyAnimeList',
								url: r.url
							});
						}
					}
				}
			}
		} catch {}
	}
	return out;
}

/** AniList + MyAnimeList reviews: manga, or anime opened from AniList (those had no reviews from around the web). */
async function fetchMangaWebComments(rawTitle: string, metaId?: number, media: 'MANGA' | 'ANIME' = 'MANGA'): Promise<ExternalComment[]> {
	const jikan = media === 'ANIME' ? 'anime' : 'manga';
	const title = rawTitle.split(' · ')[0].trim();

	const anilistTask = (async (): Promise<ExternalComment[]> => {
		const list: ExternalComment[] = [];
		try {
			const query = metaId
				? `query($id:Int){Media(id:$id,type:${media}){reviews(sort:RATING_DESC,perPage:20){nodes{id summary body score createdAt user{name avatar{medium}}}}}}`
				: `query($s:String){Media(search:$s,type:${media}){reviews(sort:RATING_DESC,perPage:20){nodes{id summary body score createdAt user{name avatar{medium}}}}}}`;
			const variables = metaId ? { id: metaId } : { s: title };
			const res = await fetch(ANILIST, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ query, variables }),
				signal: AbortSignal.timeout(6_000)
			});
			if (res.ok) {
				const jsonRes = (await res.json()) as {
					data?: {
						Media?: {
							reviews?: {
								nodes?: {
									id: number;
									summary?: string;
									body?: string;
									score?: number;
									createdAt?: number;
									user?: { name?: string; avatar?: { medium?: string } };
								}[];
							};
						};
					};
				};
				for (const r of jsonRes.data?.Media?.reviews?.nodes ?? []) {
					const text = (r.summary || r.body || '').replace(/<[^>]+>/g, '').replace(/~!|!~/g, '').trim();
					if (!text) continue;
					const score10 = typeof r.score === 'number' && r.score > 0
						? Math.max(1, Math.min(10, Math.round(r.score / 10)))
						: null;
					list.push({
						id: `al:${r.id}`,
						author: r.user?.name || 'AniList reader',
						avatar: r.user?.avatar?.medium ?? null,
						rating: score10,
						body: text.slice(0, 1500),
						at: (r.createdAt ?? 0) * 1000 || Date.now(),
						source: 'AniList',
						url: `https://anilist.co/review/${r.id}`
					});
				}
			}
		} catch {}
		return list;
	})();

	const malTask = (async (): Promise<ExternalComment[]> => {
		const list: ExternalComment[] = [];
		if (!title) return list;
		try {
			const sRes = await fetch(`https://api.jikan.moe/v4/${jikan}?q=${encodeURIComponent(title)}&limit=1`, {
				signal: AbortSignal.timeout(2_200)
			});
			if (sRes.ok) {
				const sj = (await sRes.json()) as { data?: { mal_id?: number }[] };
				const malId = sj.data?.[0]?.mal_id;
				if (malId) {
					const rRes = await fetch(`https://api.jikan.moe/v4/${jikan}/${malId}/reviews`, {
						signal: AbortSignal.timeout(2_500)
					});
					if (rRes.ok) {
						const rj = (await rRes.json()) as {
							data?: { mal_id: number; review: string; score?: number; date?: string; url?: string; user?: { username?: string; images?: { jpg?: { image_url?: string } } } }[];
						};
						for (const r of (rj.data ?? []).slice(0, 15)) {
							if (!r.review?.trim()) continue;
							list.push({
								id: `mal-${jikan === 'anime' ? 'a' : 'm'}:${r.mal_id}`,
								author: r.user?.username || 'MAL reader',
								avatar: r.user?.images?.jpg?.image_url ?? null,
								rating: typeof r.score === 'number' && r.score >= 1 && r.score <= 10 ? r.score : null,
								body: r.review.trim().slice(0, 1500),
								at: r.date ? Date.parse(r.date) || Date.now() : Date.now(),
								source: 'MyAnimeList',
								url: r.url
							});
						}
					}
				}
			}
		} catch {}
		return list;
	})();

	const [anilist, mal] = await Promise.all([anilistTask, malTask]);
	// Interleave AniList and MyAnimeList so readers immediately see reviews from multiple sites
	const out: ExternalComment[] = [];
	const maxLen = Math.max(anilist.length, mal.length);
	for (let i = 0; i < maxLen; i++) {
		if (anilist[i]) out.push(anilist[i]);
		if (mal[i]) out.push(mal[i]);
	}
	return out;
}

export const GET: RequestHandler = async ({ url }) => {
	const profile = currentProfile();
	if (url.searchParams.get('external') === '1') {
		const kind = url.searchParams.get('kind') ?? '';
		const id = url.searchParams.get('id') ?? '';
		const title = url.searchParams.get('title') ?? '';
		const metaId = Number(url.searchParams.get('meta')) || undefined;
		const cacheKey = `${kind}|${id}|${title.toLowerCase()}|${metaId ?? ''}`;
		const hit = externalCache.get(cacheKey);
		if (hit && Date.now() - hit.at < EXT_CACHE_TTL) {
			return json({ comments: hit.data });
		}
		let comments: ExternalComment[] = [];
		if (kind === 'movie' || kind === 'tv') {
			comments = await fetchTmdbReviews(kind, id, title);
		} else if (kind === 'manga') {
			comments = await fetchMangaWebComments(title, metaId);
		} else if (kind === 'anime') {
			comments = await fetchMangaWebComments(title, Number(id) || undefined, 'ANIME');
		}
		comments = comments.map((c) => ({ ...c, body: plainWriting(c.body) })).filter((c) => c.body);
		if (comments.length) externalCache.set(cacheKey, { at: Date.now(), data: comments });
		return json({ comments });
	}

	const tkey = (url.searchParams.get('tkey') ?? '').trim().slice(0, 180);
	const sort = url.searchParams.get('sort') === 'new' ? 'new' : 'top';
	if (!tkey) return json({ comments: [], online: false });

	const remote = await cloud<{ comments: unknown[] }>(
		`/v1/comments?tkey=${encodeURIComponent(tkey)}&sort=${sort}`,
		{ profile, timeout: 6_000 }
	);
	if (remote.ok && remote.data) {
		return json({ comments: remote.data.comments ?? [], online: true });
	}

	// Local fallback so comments work offline or before the Worker update is deployed
	ensureLocal();
	const meRes = await cloud<{ id?: string; name?: string; avatar?: number }>('/v1/me', { profile, timeout: 2_500 }).catch(() => null);
	const meOnline = meRes?.ok && meRes.data?.id ? meRes.data : null;
	const rows = db.prepare(
		`SELECT c.id, c.parent_id AS parentId, c.profile, c.name, c.body, c.rating, c.spoiler, c.at,
			(SELECT count(*) FROM local_comment_votes v WHERE v.comment_id = c.id) AS votes,
			EXISTS (SELECT 1 FROM local_comment_votes v WHERE v.comment_id = c.id AND v.profile = ?) AS voted
		FROM local_comments c
		WHERE c.tkey = ? AND c.deleted = 0
		ORDER BY ${sort === 'new' ? 'c.at DESC' : 'votes DESC, c.at DESC'} LIMIT 200`
	).all(profile, tkey) as Record<string, unknown>[];
	return json({
		online: false,
		comments: rows.map((r) => {
			const isMine = Number(r.profile) === profile;
			return {
				id: Number(r.id),
				parentId: r.parentId ? Number(r.parentId) : null,
				account: isMine && meOnline?.id ? meOnline.id : `local:${r.profile}`,
				name: isMine && meOnline?.name ? meOnline.name : String(r.name || 'You'),
				avatar: isMine && meOnline?.avatar ? meOnline.avatar : 0,
				nameStyle: null,
				body: String(r.body ?? ''),
				rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
				spoiler: Boolean(r.spoiler),
				at: Number(r.at ?? Date.now()),
				votes: Number(r.votes ?? 0),
				voted: Boolean(r.voted),
				mine: isMine
			};
		})
	});
};

export const POST: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const body = (await request.json().catch(() => ({}))) as {
		tkey?: string;
		body?: string;
		parentId?: number | null;
		rating?: number | null;
		spoiler?: boolean;
		title?: string;
		poster?: string;
		href?: string;
	};
	const tkey = (body.tkey ?? '').trim().slice(0, 180);
	const text = (body.body ?? '').trim().slice(0, 1200);
	if (!tkey || !text) return json({ error: 'Write a comment first' }, { status: 400 });

	const remote = await cloud<{ ok: boolean; id: number; at: number }>('/v1/comments', {
		method: 'POST',
		profile,
		body: { ...body, tkey, body: text }
	});
	if (remote.ok && remote.data) return json({ ...remote.data, online: true });

	ensureLocal();
	let name = 'You';
	try {
		const pRow = db.prepare('SELECT name FROM profiles WHERE id = ?').get(profile) as { name?: string } | undefined;
		if (pRow?.name) name = pRow.name;
	} catch {}
	const now = Date.now();
	const info = db.prepare(
		'INSERT INTO local_comments (tkey, parent_id, profile, name, body, rating, spoiler, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
	).run(tkey, body.parentId ?? null, profile, name, text, typeof body.rating === 'number' ? body.rating : null, body.spoiler ? 1 : 0, now);
	return json({ ok: true, id: Number(info.lastInsertRowid), at: now, online: false });
};

export const PATCH: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const body = (await request.json().catch(() => ({}))) as { id?: number };
	const id = Number(body.id);
	if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid comment id' }, { status: 400 });

	const remote = await cloud<{ ok: boolean; voted: boolean; votes: number }>(`/v1/comments/${id}/vote`, {
		method: 'POST',
		profile,
		body: {}
	});
	if (remote.ok && remote.data) return json(remote.data);

	ensureLocal();
	const existing = db.prepare('SELECT 1 FROM local_comment_votes WHERE comment_id = ? AND profile = ?').get(id, profile);
	if (existing) {
		db.prepare('DELETE FROM local_comment_votes WHERE comment_id = ? AND profile = ?').run(id, profile);
	} else {
		db.prepare('INSERT OR IGNORE INTO local_comment_votes (comment_id, profile) VALUES (?, ?)').run(id, profile);
	}
	const row = db.prepare('SELECT count(*) AS n FROM local_comment_votes WHERE comment_id = ?').get(id) as { n?: number } | undefined;
	return json({ ok: true, voted: !existing, votes: Number(row?.n ?? 0) });
};

export const DELETE: RequestHandler = async ({ url }) => {
	const profile = currentProfile();
	const id = Number(url.searchParams.get('id'));
	if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid comment id' }, { status: 400 });

	const remote = await cloud('/v1/comments/' + id, { method: 'DELETE', profile });
	if (remote.ok) return json({ ok: true });

	ensureLocal();
	db.prepare('UPDATE local_comments SET deleted = 1 WHERE id = ? AND profile = ?').run(id, profile);
	return json({ ok: true });
};
