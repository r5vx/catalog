import { error } from '@sveltejs/kit';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join, extname, basename } from 'node:path';
import { dataDir } from '$lib/server/db';
import type { RequestHandler } from './$types';

const TYPES: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.svg': 'image/svg+xml',
	// A moving background (Settings → Personalization → Background).
	'.mp4': 'video/mp4',
	'.webm': 'video/webm'
};

/**
 * Serve an image (or a background video) from your notes folder. Read from the disk as it's sent,
 * and in parts when asked (a video asks for parts to loop and seek).
 */
export const GET: RequestHandler = async ({ params, request }) => {
	// basename() keeps a crafted name from climbing out of the folder.
	const name = basename(params.file ?? '');
	const path = join(dataDir, 'media', name);

	if (!name || !existsSync(path)) error(404, 'No such image.');

	const type = TYPES[extname(name).toLowerCase()];
	if (!type) error(415, 'Not an image.');

	const size = statSync(path).size;
	const headers: Record<string, string> = { 'Content-Type': type, 'Cache-Control': 'private, max-age=31536000', 'Accept-Ranges': 'bytes' };
	// (An SVG is a page of its own when opened by itself, and could run code as one.)
	if (type === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
	if (range && (range[1] || range[2])) {
		let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
		let end = range[1] && range[2] ? Number(range[2]) : size - 1;
		end = Math.min(end, size - 1);
		if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
		start = Math.max(0, start);
		return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
			status: 206,
			headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) }
		});
	}
	return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: { ...headers, 'Content-Length': String(size) } });
};
