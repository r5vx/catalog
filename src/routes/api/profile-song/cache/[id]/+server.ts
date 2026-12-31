import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { json } from '@sveltejs/kit';
import { VALID_SONG_ID, findSong, friendSongsKept, isMySong, searchedSong, tellSongWindow } from '$lib/server/profileSongs';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * A profile theme song kept on this computer (src/lib/server/profileSongs.ts), played straight
 * from the file: starts at once, works on phones too (they ask the computer).
 *
 * Not kept yet: 404 at once, and the profile page plays it in the desktop app's hidden YouTube
 * window instead, which keeps it as it plays. (Until 2026-12-09 this fetched YouTube's audio
 * address directly; YouTube answers only the first 1 MB of that now, so it never worked and only
 * added a wait before the fallback.)
 */

function fileResponse(found: { path: string; mime: string; size: number }, range: string | null): Response {
	const base = {
		'Content-Type': found.mime,
		'Accept-Ranges': 'bytes',
		'X-Catalog-Cached': '1',
		'Cache-Control': 'private, max-age=86400'
	};
	const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
	if (m) {
		const start = m[1] ? Number(m[1]) : 0;
		const end = m[2] ? Math.min(found.size - 1, Number(m[2])) : found.size - 1;
		if (start <= end && start < found.size) {
			const stream = createReadStream(found.path, { start, end });
			return new Response(Readable.toWeb(stream) as ReadableStream, {
				status: 206,
				headers: { ...base, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${found.size}` }
			});
		}
	}
	const stream = createReadStream(found.path);
	return new Response(Readable.toWeb(stream) as ReadableStream, { status: 200, headers: { ...base, 'Content-Length': String(found.size) } });
}

export const HEAD: RequestHandler = async ({ params }) => {
	const found = findSong(params.id);
	if (!found) return new Response(null, { status: 404 });
	return new Response(null, {
		status: 200,
		headers: { 'Content-Type': found.mime, 'Content-Length': String(found.size), 'Accept-Ranges': 'bytes', 'X-Catalog-Cached': '1' }
	});
};

export const GET: RequestHandler = async ({ params, request }) => {
	if (!VALID_SONG_ID.test(params.id)) return new Response('Invalid id', { status: 400 });
	const found = findSong(params.id);
	if (!found) return new Response('Not kept yet', { status: 404 });
	return fileResponse(found, request.headers.get('range'));
};

/** Wanted soon (the owner's own song, one just picked): fetched next, while Catalog is quiet. */
export const POST: RequestHandler = async ({ params, url }) => {
	const id = params.id;
	if (!VALID_SONG_ID.test(id)) return json({ ok: false }, { status: 400 });
	if (findSong(id)) return json({ ok: true, cached: true });
	// "Mine" is only this profile's own song, or one it just searched for and is trying out: `?mine=1`
	// on any other YouTube id doesn't make it ours (it used to let any id be fetched on demand).
	const wantsMine = url.searchParams.get('mine') === '1';
	const mine = isMySong(id) || (wantsMine && searchedSong(currentProfile(), id));
	if (wantsMine && !mine) return json({ ok: true, cached: false, caching: false });
	// A friend's song, with friends' songs turned off in Settings → Storage: not kept.
	if (!mine && !friendSongsKept()) return json({ ok: true, cached: false, caching: false });
	const asked = tellSongWindow({ action: 'cache', videoId: id });
	return json({ ok: true, cached: false, caching: asked });
};
