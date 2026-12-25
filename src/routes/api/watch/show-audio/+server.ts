import { json } from '@sveltejs/kit';
import { languageNameOf } from '$lib/i18n/languages';
import { keepShowAudio, keptShowAudio } from '$lib/server/likelyCopy';
import type { RequestHandler } from './$types';

/**
 * The language picked for a show, per profile, kept in the library: every device goes on in it. (It was kept in the
 * browser alone at first, which lost it: Dungeon Meshi came back on the dub after every update.)
 * GET ?title= → { audio } ("Japanese", '' for none); POST { title, audio }.
 */
export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title') ?? '';
	return json({ audio: title.trim() ? keptShowAudio(title) : '' });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { title?: string; audio?: string } | null;
	const title = String(body?.title ?? '');
	const audio = languageNameOf(String(body?.audio ?? ''));
	if (title.trim() && audio) keepShowAudio(title, audio);
	return json({ ok: true });
};
