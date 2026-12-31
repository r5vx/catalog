/**
 * The languages Catalog can be shown in (Settings → Language), and what each one means for
 * playback: the names copies, audio tracks and subtitles use for it, its TMDB code for titles
 * and descriptions, and whether Movy has a dubbed copy in it.
 *
 * Used on the page and on the server, so nothing here may import either side.
 */

export type LanguageCode = 'en' | 'es' | 'fr' | 'de' | 'pt' | 'it' | 'hi' | 'ja' | 'ko' | 'zh' | 'ar' | 'ru' | 'tl';

export type Language = {
	code: LanguageCode;
	/** Its English name, the way copies and subtitle lists name it ("Spanish"). */
	name: string;
	/** Its own name for itself ("Español"), shown in the language picker. */
	native: string;
	/** Written right to left. */
	rtl?: boolean;
	/** TMDB's language code for titles and descriptions. */
	tmdb: string;
	/** The locale dates and numbers are written in. */
	locale: string;
	/** Other ways copies and tracks name it (lower case), besides its name, native name and code. */
	aliases: string[];
	/** Movy has a dubbed copy in it (sources/movy.ts). */
	movy?: boolean;
};

export const LANGUAGES: Language[] = [
	{ code: 'en', name: 'English', native: 'English', tmdb: 'en-US', locale: 'en-US', aliases: ['eng'] },
	{ code: 'es', name: 'Spanish', native: 'Español', tmdb: 'es-MX', locale: 'es-MX', aliases: ['spa', 'castellano', 'latino', 'latin american spanish', 'esp'], movy: true },
	{ code: 'fr', name: 'French', native: 'Français', tmdb: 'fr-FR', locale: 'fr-FR', aliases: ['fre', 'fra', 'vf', 'vff', 'truefrench'], movy: true },
	{ code: 'de', name: 'German', native: 'Deutsch', tmdb: 'de-DE', locale: 'de-DE', aliases: ['ger', 'deu'], movy: true },
	{ code: 'pt', name: 'Portuguese', native: 'Português', tmdb: 'pt-BR', locale: 'pt-BR', aliases: ['por', 'brazilian portuguese', 'pt-br', 'dublado'] },
	{ code: 'it', name: 'Italian', native: 'Italiano', tmdb: 'it-IT', locale: 'it-IT', aliases: ['ita'] },
	{ code: 'hi', name: 'Hindi', native: 'हिन्दी', tmdb: 'hi-IN', locale: 'hi-IN', aliases: ['hin'], movy: true },
	{ code: 'ja', name: 'Japanese', native: '日本語', tmdb: 'ja-JP', locale: 'ja-JP', aliases: ['jpn', 'jap'] },
	{ code: 'ko', name: 'Korean', native: '한국어', tmdb: 'ko-KR', locale: 'ko-KR', aliases: ['kor'] },
	{ code: 'zh', name: 'Chinese', native: '中文', tmdb: 'zh-CN', locale: 'zh-CN', aliases: ['chi', 'zho', 'cn', 'mandarin', 'chinese (simplified)', 'cantonese'] },
	{ code: 'ar', name: 'Arabic', native: 'العربية', rtl: true, tmdb: 'ar-SA', locale: 'ar', aliases: ['ara'] },
	{ code: 'ru', name: 'Russian', native: 'Русский', tmdb: 'ru-RU', locale: 'ru-RU', aliases: ['rus'] },
	{ code: 'tl', name: 'Filipino', native: 'Filipino', tmdb: 'tl-PH', locale: 'fil-PH', aliases: ['tagalog', 'fil', 'tgl'] }
];

export const languageByCode = (code: string | null | undefined): Language | undefined => LANGUAGES.find((l) => l.code === code);

/** The language a name, code or track label means ("Spanish", "spa", "Español", "es-419"), if one of these. */
export function languageFromLabel(label: string | null | undefined): Language | undefined {
	const text = (label ?? '').trim().toLowerCase();
	if (!text) return undefined;
	const head = text.split(/[-_ (]/)[0];
	return LANGUAGES.find(
		(l) => l.code === head || l.name.toLowerCase() === text || l.native.toLowerCase() === text || text.startsWith(l.name.toLowerCase()) || l.aliases.includes(text) || l.aliases.includes(head)
	);
}

const world = (() => {
	try {
		return new Intl.DisplayNames(['en'], { type: 'language' });
	} catch {
		return null;
	}
})();
const nameOfCode = (code: string) => {
	try {
		const name = world?.of(code) ?? '';
		return name.toLowerCase() === code.toLowerCase() ? '' : name;
	} catch {
		return '';
	}
};
/** Every language's code by its English name in lower case: tells a track called "Ukrainian" from one called "Stereo". */
let codes: Map<string, string> | undefined;
function codeOfName(name: string): string | undefined {
	if (!codes) {
		const letters = [...'abcdefghijklmnopqrstuvwxyz'];
		codes = new Map(letters.flatMap((a) => letters.map((b) => [nameOfCode(a + b).toLowerCase(), a + b] as const)).filter(([one]) => one));
	}
	return codes.get(name.toLowerCase());
}

/** A language's English name the way another one says it ("Estonian" is "Estnisch" in German), if it is one. */
export function languageIn(name: string, locale: string): string | undefined {
	const code = codeOfName(name);
	return code && (new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? undefined);
}

/** Any language's English name, from its code or a track's label ("uk", "ukr", "Ukrainian"); '' when it isn't one. */
export function languageNameOf(label: string | null | undefined): string {
	const text = (label ?? '').trim();
	const own = languageFromLabel(text)?.name;
	if (own || !text) return own ?? '';
	const code = /^([a-z]{2,3})([-_][a-z0-9]+)*$/i.exec(text)?.[1].toLowerCase() ?? '';
	const name = !code ? text : /^(und|mul|mis|zxx|unk|qaa)$/.test(code) ? '' : nameOfCode(code);
	if (!name) return '';
	// ("Norwegian Bokmål" is Norwegian, "Mandarin Chinese" Chinese.)
	const known = codeOfName(name.split(/[^\p{L}]/u)[0]) ?? codeOfName(name);
	return languageFromLabel(name)?.name ?? (known ? nameOfCode(known) : code ? name : '');
}

/** A copy's file name mentions this language ("…HINDI.Dual.Audio…", "[Latino]"), so it likely has it. */
export function nameMentions(language: Language, fileName: string | null | undefined): boolean {
	if (!fileName || language.code === 'en') return false;
	const words = [language.name, ...language.aliases.filter((a) => a.length >= 3 && !/\s/.test(a))].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(`(^|[^a-z])(${words.join('|')})([^a-z]|$)`, 'i').test(fileName);
}

/** What a profile chose in Settings → Language. */
export type LanguagePrefs = {
	/** The words on screen. */
	app: LanguageCode;
	/** Legacy manual dub choice, kept so old saved prefs still parse. */
	dub: LanguageCode | '';
	/** Audio language wanted first; '' = follow the app language. */
	audio: LanguageCode | '';
	/** Subtitles in this language come first; '' = follow the app language. */
	subtitles: LanguageCode | '';
	/** When there are none in that language, English ones instead. */
	subtitlesEnglishToo: boolean;
	/** Subtitles turn on by themselves when what you hear isn't your subtitle language. */
	subtitlesWhenForeign: boolean;
	/** Titles and descriptions from TMDB in the app language, where TMDB has them. */
	titles: boolean;
	/** Dates and times written the way the language writes them. */
	dates: boolean;
	/** Right to left for Arabic (some people prefer the usual layout with Arabic words). */
	rtlLayout: boolean;
};

export const DEFAULT_PREFS: LanguagePrefs = {
	app: 'en',
	dub: '',
	audio: '',
	subtitles: '',
	subtitlesEnglishToo: true,
	subtitlesWhenForeign: false,
	titles: true,
	dates: true,
	rtlLayout: true
};

/** Prefs from what was kept (anything missing or wrong falls back to the defaults). */
export function readPrefs(raw: unknown): LanguagePrefs {
	const kept = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof LanguagePrefs, unknown>>;
	const code = (v: unknown, empty: boolean) => (typeof v === 'string' && (languageByCode(v) || (empty && v === '')) ? v : null);
	return {
		app: (code(kept.app, false) as LanguageCode) ?? DEFAULT_PREFS.app,
		dub: (code(kept.dub, true) as LanguageCode | '') ?? DEFAULT_PREFS.dub,
		audio: (code(kept.audio, true) as LanguageCode | '') ?? DEFAULT_PREFS.audio,
		subtitles: (code(kept.subtitles, true) as LanguageCode | '') ?? DEFAULT_PREFS.subtitles,
		subtitlesEnglishToo: typeof kept.subtitlesEnglishToo === 'boolean' ? kept.subtitlesEnglishToo : DEFAULT_PREFS.subtitlesEnglishToo,
		subtitlesWhenForeign: typeof kept.subtitlesWhenForeign === 'boolean' ? kept.subtitlesWhenForeign : DEFAULT_PREFS.subtitlesWhenForeign,
		titles: typeof kept.titles === 'boolean' ? kept.titles : DEFAULT_PREFS.titles,
		dates: typeof kept.dates === 'boolean' ? kept.dates : DEFAULT_PREFS.dates,
		rtlLayout: typeof kept.rtlLayout === 'boolean' ? kept.rtlLayout : DEFAULT_PREFS.rtlLayout
	};
}

/**
 * Any spoken language's short code, from its name, one of Catalog's names or an alias ("Polish" → "pl",
 * "Japanese" → "ja"). Empty when nothing says. Unlike `languageFromLabel`, not limited to Catalog's 12.
 */
export function languageCodeOf(label: string | null | undefined): string {
	const own = languageFromLabel(label);
	if (own) return own.code;
	const text = (label ?? '').trim();
	if (!text) return '';
	if (/^[a-z]{2,3}$/i.test(text)) return text.toLowerCase();
	const name = languageNameOf(text);
	return name ? (codeOfName(name) ?? '') : '';
}

/** The subtitle language in effect: the one picked, else the app language. */
export const subtitleLanguage = (prefs: LanguagePrefs): LanguageCode => prefs.subtitles || prefs.app;
/** The languages subtitles are wanted in, best first: that one, then English unless Settings → Language says not to. */
export const subtitleLanguages = (prefs: LanguagePrefs): LanguageCode[] => [...new Set<LanguageCode>([subtitleLanguage(prefs), ...(prefs.subtitlesEnglishToo ? (['en'] as const) : [])])];
