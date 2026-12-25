/*
 * Catalog's words in another language (Settings → Language), on every line of every page.
 *
 * Works like the code's other wording (altSwap.ts): it looks at every line on screen, and every
 * line drawn or changed after, and a line it has a translation for shows that instead. The pages
 * themselves stay in English, so a new screen is only untranslated, never broken.
 *
 * A line is tried as a whole, then without its arrows, ticks and colons ("+ Add", "Audio
 * language:"), then against the patterns with numbers in them ("18 episodes", "3 days ago"),
 * then piece by piece between " · " ("2015 · TV Shows · 18 episodes"), then sentence by sentence
 * when Catalog has every one. A sentence with bold words or a link in it is one line too: see
 * doSentence(). Dates and times ("Dec 11, 2026", "9:41 PM") are written the language's way.
 * Placeholders, tooltips and screen-reader labels are translated too, and the window's title.
 *
 * Never touched: typing, notes, code, subtitles, chat, and anything marked `data-no-translate`
 * or `translate="no"`; and lines longer than a button's, which are somebody's writing.
 */
import { languageByCode, languageIn, type Language, type LanguageCode } from './languages';

type Dict = Record<string, string>;
const words = import.meta.glob<{ default: Dict }>('./words/*.ts');

/**
 * A language's dictionary, each line's English and what it is there. Settings → Language asks for it
 * as soon as a language is pointed at, so picking it switches with nothing left to fetch.
 */
export const dictionaryFor = async (code: string): Promise<Dict> => (await words[`./words/${code}.ts`]?.())?.default ?? {};

const LEAVE_ALONE = 'script, style, textarea, input, [contenteditable], [data-plain], [data-no-translate], [translate="no"], code, pre, .subtitle-display, .chat-body, .note-body';
const LONGEST = 200;
const ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'data-tip'];

/** `starts`: what the line has to begin with, its capitals included; `loose` and `short`: see fits(). */
type Pattern = { re: RegExp; to: string; names: string[]; letters: number; starts: string; loose: boolean; short: boolean; stop: boolean; marked: boolean };

let exact = new Map<string, string>();
let lower = new Map<string, string>();
let patterns: Pattern[] = [];
let locale = 'en-US';
let datesToo = true;
let active: LanguageCode = 'en';
let observer: MutationObserver | null = null;
let titleObserver: MutationObserver | null = null;
/** What each line said before, and what it was changed to (so its own change isn't redone). */
const written = new WeakMap<Text, { from: string; to: string }>();
const attrWritten = new WeakMap<Element, Record<string, { from: string; to: string }>>();
const cache = new Map<string, string | null>();

/** Arrows, ticks, plus signs and the like around the words. */
const EDGE = /^([\s▶►✓✔+←→↑↓•·:…*"“”'‘’()\[\]-]*)(.*?)([\s▶►✓✔+←→↑↓•·:…*"“”'‘’()\[\]-]*)$/s;

/** Signs that used to be typed in the lines and are icons now: "✓ In library" also stands for "In library". */
const SIGNS = /^(?:\+ |[▶✓←→↑↓↗★☆♡\s])+|[▶✓←→↑↓↗★☆♡\s]+$/gu;

const isNumber = (name: string) => name === 'n' || name === 'm';
/** {d}: a day or a time (readDate), where a line reads differently with one: "Added {d}" beside "Added {x}". */
const isDate = (name: string) => name === 'd';
/** {l} and {k}: people or sources, "Ann", "Ann and Ben", "Ann and 3 others". */
const isList = (name: string) => name === 'l' || name === 'k';
/** {t} and {s}: a title's or a person's name, which stays as it is: "Play Home" is the movie, not the page. */
const isName = (name: string) => name === 't' || name === 's';
/** "S2 E12": a part after it is the episode's name, unless there's a number in it ("9 min left") or it's one of these. */
const EPISODE = /^S\d+ ?E\d+$/;
const HOW_FAR = new Set(['Watched', 'Up next', 'New episode', 'Choose release']);

/** Words that join others in any English sentence: "{x} of {y}" is Catalog's "3 of 11", and "House of the Dragon". */
const JOINERS = new Set(['of', 'and', 'in', 'on', 'by', 'as', 'vs', 'to', 'for', 'from', 'with', 'at', 'or']);
/** Left in English inside another language's line, so never what a pattern's hole is for. */
const HELPERS = new Set(['is', 'are', 'was', 'were', 'has', 'have', 'this', 'these', 'it', 'them']);
/** "12", "45%", "1.2 GB", "S2". */
const NUMBERED = /^[A-Z]{0,2}\d[\d.,:%/–-]*( ?(%|[KMGT]B|GB|min|h|s|m|d))?$/;
/** A name or a title, not the rest of a sentence: "Violet Evergarden", "10 Things…", "“Up”". */
const NAMED = /^["“'‘¡¿(\[]?[\p{Lu}\p{Lo}\d]/u;
/** One sentence after another: somebody's writing (not "Dr. Stone" or "Cells at Work! Code Black"). */
const PROSE = /\p{Ll}{3}\.["”')]? +["“'(]?\p{Lu}/u;
const LONGEST_NAME = 110;

function compile(dict: Dict): void {
	exact = new Map();
	lower = new Map();
	patterns = [];
	cache.clear();
	const bare = Object.entries(dict).map(([from, to]) => [from.replace(SIGNS, ''), to.replace(SIGNS, '')]);
	for (const [from, to] of [...Object.entries(dict), ...bare.filter(([from]) => !(from in dict))]) {
		if (!to) continue;
		if (from.includes('{')) {
			const names: string[] = [];
			const source = from
				.split(/(\{[a-z]+\})/)
				.map((part) => {
					const m = part.match(/^\{([a-z]+)\}$/);
					if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
					names.push(m[1]);
					// {n} and {m}: a number ("1,234", "4.5"); anything else: some words.
					return isNumber(m[1]) ? '(\\d[\\d,.]*)' : '(.+?)';
				})
				.join('');
			const own = from.replace(/\{[a-z]+\}/g, ' ').match(/[A-Za-z']+/g) ?? [];
			patterns.push({
				re: new RegExp(`^${source}$`, 'i'),
				to,
				names,
				letters: from.replace(/\{[a-z]+\}/g, '').length,
				starts: from.slice(0, from.indexOf('{')),
				loose: own.every((word) => JOINERS.has(word.toLowerCase())),
				short: own.join('').length <= 6,
				stop: /[.!?…]$/.test(from),
				marked: from.includes('<')
			});
		} else {
			exact.set(from, to);
			lower.set(from.toLowerCase(), to);
		}
	}
	// The one with most words of its own first ("{n} episodes left" before "{n} episodes"), then the one
	// whose holes take least ("Added {d}" and "of {n} MB" before "Added {x}" and "of {x} MB").
	const narrow = (pattern: Pattern) => pattern.names.filter((name) => isDate(name) || isNumber(name)).length;
	patterns.sort((a, b) => b.letters - a.letters || narrow(b) - narrow(a) || a.names.length - b.names.length);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** The whole names, then the short ones. */
const either = (names: string[]) => [...names, ...names.map((name) => name.slice(0, 3))].join('|');
const WRITTEN_DATE = new RegExp(`^(?:(${either(WEEKDAYS)})(?:,? |$))?(?:(${either(MONTHS)})(?: (\\d{1,2}))?(?:,? (\\d{4}))?(?:, |$))?(?:(\\d{1,2})(?::(\\d{2}))? ?(AM|PM))?$`, 'i');

/**
 * The day or time a text stands for and the parts of it that are written, when it's one the way
 * Catalog writes them (dates.ts): "Dec 11, 2026", "December 2026", "Sat, Dec 12", "Sat 7:30 PM",
 * "Dec 11, 2026, 9:41 PM".
 */
function readDate(text: string): { at: Date; as: Intl.DateTimeFormatOptions } | null {
	const [, weekday, month, day, year, hour, minute, half] = text.match(WRITTEN_DATE) ?? [];
	// ("May", "Sun" and "Sat" by themselves are words too.)
	if (text.length < 4 || !(weekday || month || hour)) return null;
	const place = (names: string[], word: string) => names.findIndex((name) => name.toLowerCase().startsWith(word.toLowerCase()));
	const on = weekday ? place(WEEKDAYS, weekday) : 0;
	// (2026-11-29 was a Sunday.)
	let at = new Date(2026, 10, 29 + on);
	if (month) {
		const inYear = (one: number) => new Date(one, place(MONTHS, month), Number(day ?? 15));
		const now = new Date().getFullYear();
		// "Sat, Dec 12" is this year's, unless that's no Saturday.
		at = inYear(Number(year ?? (weekday ? [now, now - 1, now + 1].find((one) => inYear(one).getDay() === on) : undefined) ?? now));
	}
	at.setHours(hour ? (Number(hour) % 12) + (half.toUpperCase() === 'PM' ? 12 : 0) : 12, Number(minute ?? 0));
	const length = (name?: string) => (!name ? undefined : name.length > 3 ? 'long' : 'short');
	return {
		at,
		as: { weekday: length(weekday), month: length(month), day: day ? 'numeric' : undefined, year: year ? 'numeric' : undefined, hour: hour ? 'numeric' : undefined, minute: minute ? '2-digit' : undefined }
	};
}

/** A day or time the language's own way, or null when the text isn't one. */
function dateOrTime(text: string): string | null {
	const read = datesToo ? readDate(text) : null;
	if (!read) return null;
	const written = read.at.toLocaleString(locale, read.as);
	// ("18" for "6 PM" doesn't read as a time.)
	return /\D/.test(written) ? written : read.at.toLocaleString(locale, { ...read.as, minute: '2-digit' });
}

/** One line in the language, or null when there's nothing for it. */
export function translateLine(text: string, depth = 0): string | null {
	if (active === 'en' || !text || depth > 3) return null;
	if (cache.has(text)) return cache.get(text)!;
	const answer = lineFor(text, depth);
	if (cache.size > 6000) cache.clear();
	// (Nothing found for a piece deep inside a line isn't kept: on its own it may still be found.)
	if (answer || !depth) cache.set(text, answer);
	return answer;
}

/** The German words here that aren't nouns: only those lose their capital inside a line. */
const NOT_A_NOUN = /^(Ab|Alle|Als|Am|An|Auf|Aus|Bei|Bis|Diese[mnrs]?|Ein|Eine[mnrs]?|Für|Gerade|Gestern|Heute|Im|In|Jede[mnrs]?|Kein|Keine[mnrs]?|Mit|Morgen|Nach|Neu|Nicht|Noch|Nur|Seit|Über|Um|Und|Unter|Von|Vor|Zu|Zum|Zur)\b/;

/** Starts the way the English here does: "friends" found as "Friends" is "amigos", and "Play all" found as "play all" is "Alle abspielen". */
function startLike(english: string, other: string): string {
	if (/^\p{Ll}/u.test(english) && /^\p{Lu}(\p{Ll}|\s)/u.test(other) && (active !== 'de' || NOT_A_NOUN.test(other))) return other[0].toLocaleLowerCase(locale) + other.slice(1);
	if (/^\p{Lu}/u.test(english) && /^\p{Ll}/u.test(other)) return other[0].toLocaleUpperCase(locale) + other.slice(1);
	return other;
}

/** The dictionary's line for exactly this text (any case, curly or straight apostrophes). */
function lookUp(text: string): string | undefined {
	const straight = text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
	const same = exact.get(text) ?? exact.get(straight);
	if (same) return same;
	const other = lower.get(straight.toLowerCase());
	return other && startLike(straight, other);
}

function lineFor(text: string, depth: number): string | null {
	const whole = lookUp(text);
	if (whole) return whole;
	// (Bold words inside a sentence that isn't known are looked up by themselves: doLine.)
	if (text.includes('<')) return patternFor(text, depth) ?? sentences(text, depth);
	const edges = text.match(EDGE);
	// "Save Oklahoma vs Oklahoma State (Bedlam)": that bracket is the name's, not around the line.
	if (edges && /[)\]”’"'-]/.test(edges[3]) && !/[(\[“‘"'-]/.test(edges[1])) {
		const asItIs = patternFor(text, depth);
		if (asItIs) return asItIs;
	}
	if (edges && edges[2] && (edges[1] || edges[3])) {
		const core = lookUp(edges[2]) ?? patternFor(edges[2], depth) ?? dateOrTime(edges[2]);
		if (core) return edges[1] + core + edges[3];
	}
	const fromPattern = patternFor(text, depth);
	if (fromPattern) return fromPattern;
	const when = dateOrTime(text);
	if (when) return when;
	// (Subtitles come in any language there is.)
	const language = languageIn(text, locale);
	if (language) return startLike(text, language);
	// Piece by piece: "2015 · TV Shows · 18 episodes", "Movies · 315".
	for (const join of [' · ', ' — ', ' – ', ' | ']) {
		if (!text.includes(join)) continue;
		const parts = text.split(join);
		let changed = false;
		const out = parts.map((part, i) => {
			const named = EPISODE.test(parts[i - 1] ?? '') && !/\d/.test(part) && !HOW_FAR.has(part);
			const done = named ? null : translateLine(part, depth + 1);
			if (done) changed = true;
			return done ?? part;
		});
		if (changed) return out.join(join);
	}
	return sentences(text, depth);
}

/** "Showbox didn't answer. Try again in a minute.": sentence by sentence, when every one is Catalog's. */
function sentences(text: string, depth: number): string | null {
	const each = text.match(/[^ ].*?[.!?…]+(?= |$)/g) ?? [];
	if (each.length < 2 || each.join(' ') !== text) return null;
	const done = each.map((one) => translateLine(one, depth + 1));
	return done.every(Boolean) ? done.join(active === 'ja' || active === 'zh' ? '' : ' ') : null;
}

/** Whether what a pattern caught is what Catalog puts there, rather than part of a title or a description. */
function fits(pattern: Pattern, text: string, caught: string[], depth: number): boolean {
	// "S3E13 · 9 min left" is two facts, not "{x} min left".
	if (caught.some((word) => word.includes(' · '))) return false;
	if (caught.some((word, i) => isDate(pattern.names[i]) && !readDate(word))) return false;
	const words = caught.filter((_, i) => !isNumber(pattern.names[i]) && !isList(pattern.names[i]) && !isDate(pattern.names[i]));
	if (!words.length) return true;
	if (words.some((word) => HELPERS.has(word.toLowerCase()) && !lookUp(word))) return false;
	// A sentence only matches a sentence of Catalog's: "Open the door and run." isn't "Open {x}".
	if (!pattern.stop && /\p{Ll}{2}[.!?]$/u.test(text) && text.split(' ').length > 6) return false;
	if (words.some((word) => word.length > LONGEST_NAME || PROSE.test(word))) return false;
	const known = (word: string) => NUMBERED.test(word) || Boolean(lookUp(word) ?? readDate(word));
	if (pattern.loose) {
		if (words.every(known)) return true;
		// "as Violet Evergarden", "on LIVINGROOM-PC", "Army vs Navy": names, written as Catalog writes them.
		return (words.length === 1 || pattern.re.source.includes(' vs ')) && text.startsWith(pattern.starts) && words.every((word) => word.length <= 60 && NAMED.test(word));
	}
	// "Save the Last Dance" isn't "Save {x}"; "Save Adventure Time" and "Save color" are.
	return !pattern.short || words.every((word) => NAMED.test(word) || known(word) || Boolean(translateLine(word, depth + 1)));
}

/** "Ann and Ben" the language's own way: "Ann y Ben", "Ann、Ben". */
function nameList(names: string): string {
	const each = names.split(/, | and /);
	return each.length > 1 ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(each) : names;
}

function patternFor(text: string, depth: number): string | null {
	const hasDigit = /\d/.test(text);
	const marked = text.includes('<');
	for (const pattern of patterns) {
		const { re, to, names } = pattern;
		if (pattern.marked !== marked || (!hasDigit && names.some(isNumber))) continue;
		const m = text.match(re);
		if (!m || !fits(pattern, text, m.slice(1), depth)) continue;
		let out = to;
		names.forEach((name, i) => {
			const value = m[i + 1];
			// Words caught by a pattern get translated too ("Edited Dec 8" → its date).
			// ("Me" is Catalog's own word: the main profile until it's given a name.)
			const shown = isNumber(name) || (isName(name) && value !== 'Me') ? value : (translateLine(value, depth + 1) ?? (isList(name) ? nameList(value) : value));
			// (A short month brings its own full stop: "Nächste Folge 21. Jan.")
			const hole = `{${name}}`;
			out = out.replace(shown.endsWith('.') && out.includes(`${hole}.`) ? `${hole}.` : hole, () => shown);
		});
		// ("in 3 days" by the line for "In 3 days".)
		return pattern.starts && !to.startsWith('{') && !text.startsWith(pattern.starts) ? startLike(text, out) : out;
	}
	return null;
}

function leaveAlone(el: Element | null): boolean {
	return !el || Boolean(el.closest(LEAVE_ALONE));
}

/** A long line is somebody's writing unless it's one of Catalog's own, word for word. */
const inLanguage = (line: string) => (line.length > LONGEST ? (lookUp(line) ?? sentences(line, 0)) : translateLine(line));

/** What a text said before it was changed here. */
const englishOf = (node: Text) => (written.get(node)?.to === node.nodeValue ? written.get(node)!.from : (node.nodeValue ?? ''));

/** What can stand inside a sentence: bold words, a link, a button, a number. */
const INSIDE = 'a, b, strong, em, i, code, kbd, span, button';

/**
 * A sentence with those in it, as one line: "Press <Home> on the remote and open <Downloader>.",
 * and "<>" for what's left alone (a name, an address). They stay in that order in every language, so
 * each text gets its own part of the line and nothing on the page moves.
 */
function doSentence(holder: Element | null): boolean {
	if (!holder?.childElementCount || holder.childElementCount > 8 || leaveAlone(holder)) return false;
	/** The texts between and inside the elements, in turn. */
	const texts: Text[][] = [[]];
	let line = '';
	let own = '';
	for (const child of holder.childNodes) {
		if (child.nodeType === Node.TEXT_NODE) {
			texts[texts.length - 1].push(child as Text);
			line += englishOf(child as Text);
			own += englishOf(child as Text);
		} else if (child.nodeType === Node.ELEMENT_NODE) {
			const inside = child as Element;
			if (!inside.firstChild) continue;
			if (inside.childElementCount || !inside.matches(INSIDE)) return false;
			const words = leaveAlone(inside) ? [] : ([...inside.childNodes].filter((one) => one.nodeType === Node.TEXT_NODE) as Text[]);
			line += `<${words.map(englishOf).join('')}>`;
			texts.push(words, []);
		}
	}
	const parts = /[A-Za-z]/.test(own) ? inLanguage(line.replace(/\s+/g, ' ').trim())?.split(/[<>]/) : null;
	if (parts?.length !== texts.length || parts.some((part, i) => part.trim() && !texts[i].length)) return false;
	texts.forEach((nodes, i) =>
		nodes.forEach((node, at) => {
			const to = at ? '' : parts[i];
			written.set(node, { from: englishOf(node), to });
			if (node.nodeValue !== to) node.nodeValue = to;
		})
	);
	return true;
}

function doLine(node: Text): void {
	const raw = node.nodeValue ?? '';
	if (written.get(node)?.to === raw) return;
	const holder = node.parentElement;
	if (doSentence(holder) || (holder?.matches(INSIDE) && doSentence(holder.parentElement))) return;
	const text = raw.trim();
	if (!text || !/[A-Za-z]/.test(text)) return;
	if (leaveAlone(node.parentElement)) return;
	// ("{count}⏎ pages" in the code is "7⏎ pages" here; the screen shows one space.)
	const other = inLanguage(text.replace(/\s+/g, ' '));
	if (!other || other === text) return;
	const at = raw.indexOf(text);
	const to = raw.slice(0, at) + other + raw.slice(at + text.length);
	written.set(node, { from: raw, to });
	node.nodeValue = to;
}

function doAttributes(el: Element): void {
	if (leaveAlone(el) && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
	if (el.closest('[data-no-translate], [translate="no"]')) return;
	for (const name of ATTRIBUTES) {
		const value = el.getAttribute(name);
		if (!value) continue;
		const kept = attrWritten.get(el)?.[name];
		if (kept?.to === value) continue;
		const other = inLanguage(value.trim());
		if (!other || other === value) continue;
		attrWritten.set(el, { ...(attrWritten.get(el) ?? {}), [name]: { from: value, to: other } });
		el.setAttribute(name, other);
	}
}

function doAll(root: Node): void {
	if (root.nodeType === Node.TEXT_NODE) return doLine(root as Text);
	if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
	if (root.nodeType === Node.ELEMENT_NODE) doAttributes(root as Element);
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (node.nodeType === Node.TEXT_NODE) doLine(node as Text);
		else doAttributes(node as Element);
	}
}

let lastTitle = '';
/** The window's title in English, before it was changed (for putting it back). */
let titleFrom = '';
function doTitle(): void {
	const title = document.title;
	if (!title || title === lastTitle) return;
	// ("Friends · Catalog" is the show where the page's own heading, or what stands in for one, is that name.)
	const names = [...document.querySelectorAll<HTMLElement>('h1[data-no-translate], h1 [data-no-translate], [data-page-name]')].map(
		(one) => one.textContent?.trim() || one.querySelector('img')?.alt || (one as HTMLInputElement).value
	);
	const parts = title.split(' · ');
	const other = parts.some((part) => names.includes(part)) ? parts.map((part) => (names.includes(part) ? part : (translateLine(part) ?? part))).join(' · ') : translateLine(title);
	if (other && other !== title) {
		titleFrom = title;
		lastTitle = other;
		document.title = other;
	}
}

/** Every line and label changed back to Catalog's own English (nothing else is touched). */
function putBackEnglish(): void {
	observer?.disconnect();
	titleObserver?.disconnect();
	observer = titleObserver = null;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
	for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node as Text;
			const was = written.get(text);
			if (was && text.nodeValue === was.to) text.nodeValue = was.from;
			written.delete(text);
		} else {
			const el = node as Element;
			const kept = attrWritten.get(el);
			if (!kept) continue;
			for (const [name, was] of Object.entries(kept)) if (el.getAttribute(name) === was.to) el.setAttribute(name, was.from);
			attrWritten.delete(el);
		}
	}
	if (lastTitle && document.title === lastTitle) document.title = titleFrom;
	lastTitle = titleFrom = '';
	active = 'en';
}

/**
 * Changes the page to another language where it stands, without loading it again (which took a
 * second or two each time, owner 2026-12-11): the new words are fetched while the old ones still
 * show, then every line goes back to English and into the new language at once.
 */
export async function switchLanguage(code: LanguageCode, options: { dates?: boolean } = {}): Promise<void> {
	if (typeof document === 'undefined') return;
	const language = languageByCode(code);
	if (code !== 'en' && language) await dictionaryFor(code).catch(() => null);
	putBackEnglish();
	document.documentElement.lang = language?.code ?? 'en';
	if (code === 'en' || !language) {
		document.documentElement.removeAttribute('data-translating');
		return;
	}
	await startTranslating(code, options);
}

function useLanguage(language: Language, dict: Dict, dates: boolean): void {
	compile(dict);
	active = language.code;
	locale = language.locale;
	datesToo = dates;
}

/**
 * Lines for a screen that isn't one of Catalog's pages, on the computer only (server/rokuWords.ts): each in `code`, or as it
 * was. People may be asking in different languages at once, so every line makes sure it's this one's turn.
 */
export async function linesIn(code: LanguageCode, dates = true): Promise<(line: string) => string> {
	const language = languageByCode(code);
	if (code === 'en' || !language) return (line) => line;
	const dict = await dictionaryFor(code);
	return (line) => {
		if (active !== code || datesToo !== dates) useLanguage(language, dict, dates);
		return inLanguage(line) ?? line;
	};
}

/** Puts the page in `code` (or back to English: the page is reloaded then, which is simplest). */
export async function startTranslating(code: LanguageCode, options: { dates?: boolean } = {}): Promise<void> {
	if (typeof document === 'undefined') return;
	const language = languageByCode(code);
	if (!language || code === 'en') {
		document.documentElement.removeAttribute('data-translating');
		if (active !== 'en') location.reload();
		return;
	}
	useLanguage(language, await dictionaryFor(code).catch(() => ({})), options.dates !== false);
	observer?.disconnect();
	observer = new MutationObserver((records) => {
		for (const record of records) {
			if (record.type === 'characterData') doLine(record.target as Text);
			else if (record.type === 'attributes') doAttributes(record.target as Element);
			else record.addedNodes.forEach(doAll);
		}
	});
	observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ATTRIBUTES });
	doAll(document.body);
	titleObserver?.disconnect();
	const titleEl = document.querySelector('title');
	if (titleEl) {
		titleObserver = new MutationObserver(doTitle);
		titleObserver.observe(titleEl, { childList: true, characterData: true, subtree: true });
	}
	doTitle();
	document.documentElement.removeAttribute('data-translating');
}

/** The language lines are being put in now ('en' when none). */
export const translatingTo = (): LanguageCode => active;
