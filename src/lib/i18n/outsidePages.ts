/**
 * Catalog's texts outside its pages, which the translator (translate.ts) never sees: the desktop
 * program's menus, questions and notices (electron/words.cjs) and the phone app's page without a
 * connection (static/offline.html). A page hands each its own lines in the profile's language.
 */
import { onPhoneApp } from '$lib/phoneKeep.svelte';
import { titleBarBridge } from '$lib/titleBar.svelte';
import type { LanguageCode } from './languages';
import offlineLines from './offlineLines';
import { dictionaryFor } from './translate';

export async function teachOutsidePages(code: LanguageCode): Promise<void> {
	const desktop = titleBarBridge();
	if (!desktop && !onPhoneApp()) return;
	const dict = await dictionaryFor(code);
	const said = (lines: string[]) => Object.fromEntries(lines.map((line) => [line, dict[line] ?? line]));
	desktop?.words(said(await desktop.lines()));
	if (onPhoneApp()) {
		try {
			localStorage.setItem('catalog:offlineWords', JSON.stringify({ lang: code, ...said(offlineLines) }));
		} catch {}
	}
}
