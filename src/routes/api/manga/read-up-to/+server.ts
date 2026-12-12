import { error, json } from '@sveltejs/kit';
import { isMangaSource } from '$lib/server/mangaCatalog';
import { markMangaReadUpTo, safeMangaCover } from '$lib/server/mangaProgress';
import type { RequestHandler } from './$types';

const CHAPTER = /^(number|label):.{1,130}$/u;

/**
 * "Read up to chapter N" on a series page: the page sends the chapters up to N (`read`, in reading
 * order) and the ones after it that were marked (`unread`).
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const title = typeof body?.title === 'string' ? body.title.trim() : '';
	const year = Number.isInteger(body?.year) && body.year > 0 && body.year < 3000 ? (body.year as number) : undefined;
	const scope = typeof body?.scope === 'string' && body.scope.length <= 160 ? body.scope || undefined : undefined;
	const read = Array.isArray(body?.read) ? body.read : null;
	const unread = Array.isArray(body?.unread) ? body.unread : null;
	if (
		!title || title.length > 180 || !isMangaSource(body?.source) ||
		typeof body?.edition !== 'string' || !body.edition || body.edition.length > 150 ||
		!read || !unread || read.length > 3000 || unread.length > 3000 ||
		!read.every((one: unknown) => typeof (one as { chapter?: unknown })?.chapter === 'string' && CHAPTER.test((one as { chapter: string }).chapter)) ||
		!unread.every((one: unknown) => typeof one === 'string' && CHAPTER.test(one))
	)
		error(400, 'Invalid chapters');
	const metadata = Number.isSafeInteger(body?.metaId) && body.metaId > 0 ? (body.metaId as number) : undefined;
	markMangaReadUpTo(
		title, year, scope, { source: body.source, edition: body.edition },
		read.map((one: { chapter: string; label?: unknown }) => ({ chapter: one.chapter, label: typeof one.label === 'string' ? one.label.slice(0, 180) : undefined })),
		unread,
		{ cover: safeMangaCover(body.cover), metadata }
	);
	return json({ ok: true, read: read.length });
};
