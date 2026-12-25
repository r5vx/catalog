import { languageByCode } from '$lib/i18n/languages';
import { countryByName } from '$lib/i18n/places';
import { linesIn } from '$lib/i18n/translate';
import { languagePrefs } from './audioLanguage';

/** For what the computer says on the Roku, in the profile's language: the Roku shows it as it comes. (Its own words: /api/roku/words.) */
export function rokuSay(): Promise<(line: string) => string> {
	const { app, dates } = languagePrefs();
	return linesIn(app, dates);
}

/** A channel's country, likewise. */
export function rokuCountry(): (name: string) => string {
	const locale = languageByCode(languagePrefs().app)?.locale ?? 'en-US';
	return (name) => countryByName(name, locale);
}
