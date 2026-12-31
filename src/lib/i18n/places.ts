/**
 * Countries' names in Catalog's language, from the browser's own lists: nothing to translate here.
 * Mark what they're shown in with `data-no-translate`, so translate.ts leaves them.
 */
import { page } from '$app/state';
import { languageByCode, readPrefs } from './languages';

const catalogsLocale = () => languageByCode(readPrefs(page.data.language).app)?.locale ?? 'en-US';

/** "US" → "United States", or the code itself when no list has it. */
export function countryByCode(code: string): string {
	try {
		return new Intl.DisplayNames([catalogsLocale()], { type: 'region' }).of(code) ?? code;
	} catch {
		return code;
	}
}

/** What Live TV's channels say they're from ("USA", "Spain") → its code. */
function readCodes(): Map<string, string> {
	const english = new Intl.DisplayNames(['en'], { type: 'region', style: 'short' });
	const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
	const all = letters.flatMap((first) => letters.map((second) => first + second));
	return new Map([...all.map((code) => [english.of(code) ?? code, code] as const), ['USA', 'US'], ['Turkey', 'TR'], ['Africa', '002'], ['International', '001']]);
}
let codes: Map<string, string> | undefined;
/** Names already looked up (the search box asks for a thousand channels' at every letter). */
const found = new Map<string, string>();

/** "Spain" → "Spanien", for one of Live TV's channels. (The Arabic ones are from a dozen countries.) */
export function countryByName(name: string, locale = catalogsLocale()): string {
	if (locale.startsWith('en')) return name;
	const key = `${locale} ${name}`;
	let shown = found.get(key);
	if (!shown) {
		const code = (codes ??= readCodes()).get(name);
		if (code) shown = new Intl.DisplayNames([locale], { type: 'region', style: 'short' }).of(code);
		else if (name === 'Arabic') shown = new Intl.DisplayNames([locale], { type: 'language' }).of('ar');
		found.set(key, (shown ??= name));
	}
	return shown;
}
