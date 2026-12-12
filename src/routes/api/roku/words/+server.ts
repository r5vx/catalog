import { json } from '@sveltejs/kit';
import { languagePrefs } from '$lib/server/audioLanguage';
import { dictionaryFor } from '$lib/i18n/translate';
import rokuLines from '$lib/i18n/rokuLines';
import type { RequestHandler } from './$types';

/**
 * The Roku app's words in the profile's language (Settings → Language), asked once it knows who's
 * watching: only its own lines (src/lib/i18n/rokuLines.ts), English line → translation. The Roku
 * passes every label through loc() (roku/components/common.brs); a line not here stays English.
 */
export const GET: RequestHandler = async () => {
	const code = languagePrefs().app;
	if (!code || code === 'en') return json({ code: 'en', words: {} });
	const dict = await dictionaryFor(code);
	const lower = new Map(Object.entries(dict).map(([from, to]) => [from.toLowerCase(), to]));
	const words: Record<string, string> = {};
	for (const line of rokuLines) {
		const to = dict[line] ?? lower.get(line.toLowerCase());
		if (to) words[line] = to;
	}
	return json({ code, words, rtl: code === 'ar' });
};
