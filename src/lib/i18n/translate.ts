/*
 * Catalog's words in another language (Settings → Language), on every line of every page.
 *
 * Works like the code's other wording (altSwap.ts): it looks at every line on screen, and every
 * line drawn or changed after, and a line it has a translation for shows that instead. The pages
 * themselves stay in English, so a new screen is only untranslated, never broken.
 *
 * A line is tried as a whole, then without its arrows, ticks and colons ("▶ Watch", "Audio
 * language:"), then against the patterns with numbers in them ("18 episodes", "3 days ago"),
 * then piece by piece between " · " ("2015 · TV Shows · 18 episodes"). Dates and times
 * ("Dec 11, 2026", "9:41 PM") are written the language's way. Placeholders, tooltips and
 * screen-reader labels are translated too, and the window's title.
 *
 * Never touched: typing, notes, code, subtitles, chat, and anything marked `data-no-translate`
 * or `translate="no"`; and lines longer than a button's, which are somebody's writing.
 */
import { languageByCode, type LanguageCode } from './languages';

type Dict = Record<string, string>;
const loaders = import.meta.glob<{ default: Dict }>('./dict/*.ts');
/* The rest of the wording: English lines in more/lines.ts, each language's by line number in more/<code>-<part>.ts. */
const moreLines = import.meta.glob<{ default: string[] }>('./more/lines.ts');
type Part = Record<number, string> | { from: number; lines: string };
const moreParts = import.meta.glob<{ default: Part }>('./more/*-*.ts');

/**
 * A part written as plain lines (one translation a line, blank = keep the English) from line
 * `from` on, with a "#<number>" line every 25 to check nothing slipped: a block whose check
 * doesn't match is left out, so a missed line can never put words on the wrong line.
 */
function numbered(part: Part): Record<number, string> {
	if (!('lines' in part) || typeof part.lines !== 'string') return part as Record<number, string>;
	const out: Record<number, string> = {};
	let at = part.from;
	let block: [number, string][] = [];
	for (const raw of part.lines.split('\n')) {
		const check = raw.match(/^#(\d+)$/);
		if (!check) {
			if (raw.trim()) block.push([at, raw.trim()]);
			at++;
			continue;
		}
		// The block counted right up to here: keep it. Otherwise it's dropped (stays English).
		if (Number(check[1]) === at) for (const [i, to] of block) out[i] = to;
		at = Number(check[1]);
		block = [];
	}
	return out;
}

/**
 * One language's whole dictionary, asked once and kept: Settings → Language asks for it as soon as
 * a language is pointed at, so picking it switches with nothing left to fetch.
 */
const dictionaries = new Map<string, Promise<Dict>>();
export function dictionaryFor(code: string): Promise<Dict> {
	let kept = dictionaries.get(code);
	if (!kept) {
		kept = readDictionary(code);
		kept.catch(() => dictionaries.delete(code));
		dictionaries.set(code, kept);
	}
	return kept;
}

/** One language's whole dictionary: the first one plus the numbered parts. */
async function readDictionary(code: string): Promise<Dict> {
	const load = loaders[`./dict/${code}.ts`];
	const dict: Dict = load ? { ...(await load()).default } : {};
	const parts = Object.entries(moreParts).filter(([path]) => path.startsWith(`./more/${code}-`));
	if (!parts.length) return dict;
	const [english, ...loaded] = await Promise.all([moreLines['./more/lines.ts']?.().then((m) => m.default) ?? Promise.resolve([] as string[]), ...parts.map(([, load]) => load().then((m) => numbered(m.default)))]);
	for (const part of loaded) for (const [at, to] of Object.entries(part)) {
		const from = english[Number(at)];
		if (from && to && !(from in dict)) dict[from] = to;
	}
	return dict;
}

const LEAVE_ALONE = 'script, style, textarea, input, [contenteditable], [data-plain], [data-no-translate], [translate="no"], code, pre, .subtitle-display, .chat-body, .note-body';
const LONGEST = 200;
const ATTRIBUTES = ['placeholder', 'title', 'aria-label'];

/** `starts`: what the line has to begin with, its capitals included; `loose` and `short`: see fits(). */
type Pattern = { re: RegExp; to: string; names: string[]; letters: number; starts: string; loose: boolean; short: boolean; stop: boolean };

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

const isNumber = (name: string) => name === 'n' || name === 'm';
/** {l} and {k}: people or sources, "Ann", "Ann and Ben", "Ann and 3 others". */
const isList = (name: string) => name === 'l' || name === 'k';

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
	for (const [from, to] of Object.entries(dict)) {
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
				stop: /[.!?…]$/.test(from)
			});
		} else {
			exact.set(from, to);
			lower.set(from.toLowerCase(), to);
		}
	}
	// The one with most words of its own first: "{n} episodes left" before "{n} episodes".
	patterns.sort((a, b) => b.letters - a.letters || a.names.length - b.names.length);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthIndex = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase());

/** "Dec 11, 2026", "Dec 11", "December 2026", "9:41 PM", "Dec 11, 2026, 9:41 PM" in the language's own way, else null. */
function dateOrTime(text: string): string | null {
	if (!datesToo) return null;
	const both = text.match(/^([A-Z][a-z]+ .*\d), (\d{1,2}:\d{2} ?[AP]M)$/i);
	if (both) {
		const [day, time] = [dateOrTime(both[1]), dateOrTime(both[2])];
		return day && time ? `${day}, ${time}` : null;
	}
	let m = text.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? (\d{1,2})(?:, (\d{4}))?$/);
	if (m) {
		const date = new Date(Number(m[3] ?? new Date().getFullYear()), monthIndex(m[1]), Number(m[2]), 12);
		return date.toLocaleDateString(locale, m[3] ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
	}
	m = text.match(/^(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})$/);
	if (m) return new Date(Number(m[2]), monthIndex(m[1]), 15).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
	// A month on its own. ("May" is in the dictionaries: it's a word too.)
	m = text.match(/^(January|February|March|April|June|July|August|September|October|November|December)$/);
	if (m) return new Date(2026, monthIndex(m[1]), 15).toLocaleDateString(locale, { month: 'long' });
	const day = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(text.toLowerCase());
	// (2026-11-29 was a Sunday.)
	if (day >= 0) return new Date(2026, 10, 29 + day, 12).toLocaleDateString(locale, { weekday: 'long' });
	// "9:41 PM", "6 PM".
	m = text.match(/^(\d{1,2})(?::(\d{2}))? ?(AM|PM)$/i);
	if (m) {
		const at = new Date(2000, 0, 1, (Number(m[1]) % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0), Number(m[2] ?? 0));
		const short = m[2] ? '' : at.toLocaleTimeString(locale, { hour: 'numeric' });
		// ("18" alone doesn't read as a time.)
		return /\D/.test(short) ? short : at.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
	}
	return null;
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

/** The dictionary's line for exactly this text (any case, curly or straight apostrophes). */
function lookUp(text: string): string | undefined {
	const straight = text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
	const same = exact.get(text) ?? exact.get(straight);
	if (same) return same;
	const other = lower.get(straight.toLowerCase());
	// "friends" found as "Friends": "amigos", not "Amigos" (German writes its nouns with a capital anywhere).
	if (other && active !== 'de' && /^\p{Ll}/u.test(straight) && /^\p{Lu}(\p{Ll}|\s)/u.test(other)) return other[0].toLocaleLowerCase(locale) + other.slice(1);
	return other;
}

function lineFor(text: string, depth: number): string | null {
	const whole = lookUp(text);
	if (whole) return whole;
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
	// Piece by piece: "2015 · TV Shows · 18 episodes", "Movies · 315".
	for (const join of [' · ', ' — ', ' – ', ' | ']) {
		if (!text.includes(join)) continue;
		const parts = text.split(join);
		let changed = false;
		const out = parts.map((part) => {
			const done = translateLine(part, depth + 1);
			if (done) changed = true;
			return done ?? part;
		});
		if (changed) return out.join(join);
	}
	return null;
}

/** Whether what a pattern caught is what Catalog puts there, rather than part of a title or a description. */
function fits(pattern: Pattern, text: string, caught: string[], depth: number): boolean {
	// "S3E13 · 9 min left" is two facts, not "{x} min left".
	if (caught.some((word) => word.includes(' · '))) return false;
	const words = caught.filter((_, i) => !isNumber(pattern.names[i]) && !isList(pattern.names[i]));
	if (!words.length) return true;
	if (words.some((word) => HELPERS.has(word.toLowerCase()) && !lookUp(word))) return false;
	// A sentence only matches a sentence of Catalog's: "Open the door and run." isn't "Open {x}".
	if (!pattern.stop && /\p{Ll}{2}[.!?]$/u.test(text) && text.split(' ').length > 6) return false;
	if (words.some((word) => word.length > LONGEST_NAME || PROSE.test(word))) return false;
	const known = (word: string) => NUMBERED.test(word) || Boolean(lookUp(word) ?? dateOrTime(word));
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
	for (const pattern of patterns) {
		const { re, to, names } = pattern;
		if (!hasDigit && names.some(isNumber)) continue;
		const m = text.match(re);
		if (!m || !fits(pattern, text, m.slice(1), depth)) continue;
		let out = to;
		names.forEach((name, i) => {
			const value = m[i + 1];
			// Words caught by a pattern get translated too ("Edited Dec 8" → its date).
			const shown = isNumber(name) ? value : (translateLine(value, depth + 1) ?? (isList(name) ? nameList(value) : value));
			out = out.replace(`{${name}}`, () => shown);
		});
		return out;
	}
	return null;
}

function leaveAlone(el: Element | null): boolean {
	return !el || Boolean(el.closest(LEAVE_ALONE));
}

/** A long line is somebody's writing unless it's one of Catalog's own, word for word. */
const inLanguage = (line: string) => (line.length > LONGEST ? (lookUp(line) ?? null) : translateLine(line));

function doLine(node: Text): void {
	const raw = node.nodeValue ?? '';
	if (written.get(node)?.to === raw) return;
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
	const other = translateLine(title);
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

/** Puts the page in `code` (or back to English: the page is reloaded then, which is simplest). */
export async function startTranslating(code: LanguageCode, options: { dates?: boolean } = {}): Promise<void> {
	if (typeof document === 'undefined') return;
	const language = languageByCode(code);
	if (!language || code === 'en') {
		document.documentElement.removeAttribute('data-translating');
		if (active !== 'en') location.reload();
		return;
	}
	try {
		compile(await dictionaryFor(code));
	} catch {
		compile({});
	}
	active = code;
	locale = language.locale;
	datesToo = options.dates !== false;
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
