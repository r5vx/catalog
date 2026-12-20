import { error } from '@sveltejs/kit';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { basename, extname, join } from 'node:path';
import { dataDir } from '$lib/server/db';
import type { RequestHandler } from './$types';

const TYPES: Record<string, string> = {
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2'
};

/** A font file added in Settings → Personalization. */
export const GET: RequestHandler = async ({ params }) => {
	const name = basename(params.file ?? '');
	const path = join(dataDir, 'fonts', name);
	const type = TYPES[extname(name).toLowerCase()];
	if (!name || !type || !existsSync(path)) error(404, 'No such font.');
	return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
		headers: {
			'Content-Type': type,
			'Content-Length': String(statSync(path).size),
			'Cache-Control': 'private, max-age=31536000, immutable'
		}
	});
};
