import { error, json } from '@sveltejs/kit';
import { markMangaCompleted } from '$lib/server/mangaComplete';
import { addManga, isMangaAddStatus, safeMangaCover } from '$lib/server/mangaProgress';
import type { RequestHandler } from './$types';

/** How long the series page waits for the chapters to be marked; they go on being marked after it. */
const WAIT = 6000;

/**
 * Adds a manga to the library with a status (Reading, Completed, Want to read…), or changes its
 * status: from the Add page and the series page's Add to library menu. Completed marks every
 * chapter read; with `wait` the answer comes once they are. Removing is DELETE /api/manga.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const title = typeof body?.title === 'string' ? body.title.trim() : '';
	const year = Number.isInteger(body?.year) && body.year > 0 && body.year < 3000 ? (body.year as number) : undefined;
	const metaId = Number.isSafeInteger(body?.metaId) && body.metaId > 0 ? (body.metaId as number) : undefined;
	const scope = typeof body?.scope === 'string' && body.scope.length <= 160 ? body.scope || undefined : undefined;
	if (!title || title.length > 180 || !isMangaAddStatus(body?.status)) error(400, 'Invalid manga');
	const cover = safeMangaCover(body.cover);
	addManga(title, year, cover, metaId, body.status);
	if (body.status !== 'completed') return json({ ok: true });
	const marking = markMangaCompleted(title, year, scope, metaId, cover).catch(() => 0);
	const marked = body.wait === true
		? await Promise.race([marking, new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT))])
		: null;
	// (`marked` null: still being marked.)
	return json({ ok: true, marked });
};
