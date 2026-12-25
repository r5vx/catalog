import { error, json } from '@sveltejs/kit';
import { downloadTitle, titleDownloads, type AskedTitle } from '$lib/server/titleDownloads';
import type { RequestHandler } from './$types';

function askedTitle(from: Record<string, unknown>): AskedTitle {
	const title = String(from.title ?? '').trim();
	if (!title) error(400, 'Which title?');
	return { title, type: from.type === 'tv' ? 'tv' : 'movie', year: String(from.year ?? ''), tmdb: String(from.tmdb ?? ''), dub: from.dub === '1' };
}

/** What a title's page can download (titleDownloads.ts): the film, or each episode. */
export const GET: RequestHandler = async ({ url }) => {
	return json(await titleDownloads(askedTitle(Object.fromEntries(url.searchParams))));
};

/** A film, or the episodes picked, put into Downloads. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const asked = askedTitle(body ?? {});
	const episodes = Array.isArray(body.episodes) ? body.episodes.filter((e: unknown) => typeof e === 'string' && /^\d+:\d+$/.test(e)) : null;
	if (asked.type === 'tv' && !episodes?.length) return error(400, 'Which episodes?');
	const answer = await downloadTitle({
		...asked,
		poster: typeof body.poster === 'string' && body.poster ? body.poster : null,
		episodes: asked.type === 'tv' ? episodes : null,
		height: Number(body.height) || 0,
		captions: body.captions === true
	});
	if (!answer) return error(502, "This title can't be looked up right now");
	return json(answer);
};
