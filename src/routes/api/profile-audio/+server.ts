import { json } from '@sveltejs/kit';
import { dubLanguage, setAudioLanguage } from '$lib/server/audioLanguage';
import type { RequestHandler } from './$types';

/** This profile's audio language (audioLanguage.ts): GET → { language }; POST { language } ('' = same as Catalog). */
export const GET: RequestHandler = async () => json({ language: dubLanguage() });

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { language?: string } | null;
	setAudioLanguage(String(body?.language ?? ''));
	return json({ language: dubLanguage() });
};
