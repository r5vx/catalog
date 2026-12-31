/**
 * Languages for captions made from the audio (autoCaptions.ts and the hidden caption page):
 * what the native Parakeet recognizer hears, and which translation models turn its words into the
 * profile's subtitle language. Pure, so the page, the worker and the tests share one list.
 */

/** The 25 languages NVIDIA's Parakeet TDT 0.6B v3 recognises (it works out which one is spoken). */
export const PARAKEET_LANGUAGES = new Set([
	'bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt',
	'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk'
]);

export type TranslationModel = { model: string; prefix?: string };

/** Opus-MT models turning English captions into the profile's language. */
export const FROM_ENGLISH: Record<string, TranslationModel> = {
	es: { model: 'Xenova/opus-mt-en-es' },
	fr: { model: 'Xenova/opus-mt-en-fr' },
	de: { model: 'Xenova/opus-mt-en-de' },
	it: { model: 'Xenova/opus-mt-en-it' },
	pt: { model: 'Xenova/opus-mt-en-ROMANCE', prefix: '>>pt<< ' },
	ru: { model: 'Xenova/opus-mt-en-ru' },
	hi: { model: 'Xenova/opus-mt-en-hi' },
	ar: { model: 'Xenova/opus-mt-en-ar' },
	zh: { model: 'Xenova/opus-mt-en-zh' },
	ja: { model: 'Xenova/opus-mt-en-jap' },
	tl: { model: 'client-onnx-hub/opus-mt-en-tl' }
};

/** Opus-MT models turning a language's captions into English. */
export const TO_ENGLISH: Record<string, TranslationModel> = {
	es: { model: 'Xenova/opus-mt-es-en' },
	fr: { model: 'Xenova/opus-mt-fr-en' },
	de: { model: 'Xenova/opus-mt-de-en' },
	it: { model: 'Xenova/opus-mt-it-en' },
	pt: { model: 'Xenova/opus-mt-ROMANCE-en' },
	ru: { model: 'Xenova/opus-mt-ru-en' },
	hi: { model: 'Xenova/opus-mt-hi-en' },
	ar: { model: 'Xenova/opus-mt-ar-en' },
	zh: { model: 'Xenova/opus-mt-zh-en' },
	ja: { model: 'Xenova/opus-mt-ja-en' },
	ko: { model: 'Xenova/opus-mt-ko-en' },
	tl: { model: 'client-onnx-hub/opus-mt-tl-en' }
};

export type TranslationStage = { from: string; to: string; model: TranslationModel };

/**
 * How to get from captions in `from` to captions in `to`: none when they're the same language,
 * one model when English is either side, otherwise through English. Null when no model exists.
 */
export function translationStages(from: string, to: string): TranslationStage[] | null {
	if (!from || !to || from === to) return [];
	if (to === 'en') {
		const model = TO_ENGLISH[from];
		return model ? [{ from, to, model }] : null;
	}
	if (from === 'en') {
		const model = FROM_ENGLISH[to];
		return model ? [{ from, to, model }] : null;
	}
	const intoEnglish = TO_ENGLISH[from];
	const outOfEnglish = FROM_ENGLISH[to];
	return intoEnglish && outOfEnglish
		? [{ from, to: 'en', model: intoEnglish }, { from: 'en', to, model: outOfEnglish }]
		: null;
}
