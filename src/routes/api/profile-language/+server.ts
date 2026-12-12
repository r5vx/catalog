import { json } from '@sveltejs/kit';
import { languagePrefs, saveLanguagePrefs } from '$lib/server/audioLanguage';
import type { LanguagePrefs } from '$lib/i18n/languages';
import type { RequestHandler } from './$types';

/** This profile's language choices (Settings → Language): GET → prefs; POST any of them → prefs. */
export const GET: RequestHandler = async () => json(languagePrefs());

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Partial<LanguagePrefs> | null;
	return json(saveLanguagePrefs(body && typeof body === 'object' ? body : {}));
};
