/**
 * Anti-bypass hate-speech & slur detector for public display names (global leaderboards & friends).
 * Strictly targets hate speech, racial/homophobic/ableist slurs, extremist hate terms, and
 * CSAM/sexual-violence terms — casual profanity (e.g. "fuck", "shit") is intentionally allowed.
 *
 * Handles Unicode NFKD diacritics, zero-width characters, Cyrillic/Greek homoglyphs, leetspeak,
 * symbol separators (n.i.g.g.e.r), and stretched repeats while protecting benign words (Scunthorpe-safe).
 */

const HOMOGLYPHS: Record<string, string> = {
	'\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c',
	'\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0455': 's', '\u0458': 'j',
	'\u04bb': 'h', '\u0501': 'd', '\u0261': 'g', '\u03b1': 'a', '\u03b5': 'e',
	'\u03b9': 'i', '\u03bf': 'o', '\u03c1': 'p', '\u03c5': 'u', '\u03c7': 'x',
	'\u03ba': 'k', '\u03bd': 'v', '\u03c4': 't', '\u03bc': 'm', '\u0131': 'i',
	'\u00df': 'ss', '\u00f8': 'o', '\u0142': 'l', '\u0111': 'd', '\u00fe': 'th'
};

const LEET: Record<string, string> = {
	'0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '6': 'g', '7': 't', '8': 'b', '9': 'g',
	'@': 'a', '$': 's', '!': 'i', '|': 'i', '+': 't', '(': 'c', '<': 'c', '£': 'e', '€': 'e'
};

const CATEGORIES: { reason: string; terms: string[]; wordOnly?: boolean; exact?: boolean }[] = [
	{
		reason: 'racial or ethnic slur',
		terms: ['nigger', 'nigga', 'negro', 'chink', 'gook', 'kike', 'spic', 'wetback', 'beaner', 'coon', 'darkie', 'raghead', 'towelhead', 'paki', 'jigaboo', 'sandnigger']
	},
	{
		reason: 'homophobic or transphobic slur',
		terms: ['faggot', 'fagget', 'fagot', 'fag', 'tranny', 'dyke']
	},
	{
		reason: 'ableist slur',
		terms: ['retard', 'retarded']
	},
	{
		reason: 'extremist hate term',
		terms: ['hitler', 'nazi', 'heilhitler', 'whitepower', 'swastika']
	},
	{
		// Only with all three letters: squeezed to "kk" or "k" it matched every name with a k in it
		// ("Tuff Dark Dragon", "Alt Rock 2004", 2026-12-11).
		reason: 'extremist hate term',
		terms: ['kkk'],
		exact: true
	},
	{
		reason: 'sexual violence or CSAM term',
		terms: ['pedophile', 'pedofile', 'rapist', 'childporn', 'cpvideo']
	},
	{
		reason: 'self-harm encouragement',
		terms: ['kys'],
		wordOnly: true
	}
];

const SAFE_WORDS = new Set([
	'class', 'classic', 'classical', 'classify', 'glass', 'grass', 'brass', 'bass', 'mass',
	'pass', 'passing', 'passion', 'compass', 'assist', 'assistant', 'assassin', 'assassins',
	'nigeria', 'nigerian', 'niger', 'bigger', 'digger', 'trigger', 'figure', 'finger', 'night',
	'knight', 'midnight', 'tonight', 'ignite', 'dignity', 'signal', 'sign', 'design', 'assign',
	'benign', 'malign', 'enigma', 'spicy', 'spice', 'spices', 'spicier', 'raccoon', 'racoon',
	'cocoon', 'tycoon', 'lagoon', 'balloon', 'cartoon', 'saloon', 'platoon', 'monsoon', 'baboon',
	'spoon', 'moon', 'noon', 'soon', 'toon', 'grape', 'grapes', 'drape', 'scrape', 'therapist',
	'pakistan', 'pakistani', 'retardant', 'retarder', 'faglord'
]);

function normalizeRaw(input: string): string {
	const s = input
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
		.toLowerCase();
	let out = '';
	for (const ch of s) out += HOMOGLYPHS[ch] ?? LEET[ch] ?? ch;
	return out;
}

function squash(s: string, maxRepeat: number): string {
	const re = new RegExp(`([a-z])\\1{${maxRepeat},}`, 'g');
	return s.replace(re, (_, c: string) => c.repeat(maxRepeat));
}

export function checkDisplayName(name: string): { flagged: boolean; reason: string | null; matched: string | null } {
	if (!name || typeof name !== 'string') return { flagged: false, reason: null, matched: null };
	const norm = normalizeRaw(name);
	const rawTokens = norm.split(/[^a-z]+/).filter(Boolean);
	const strippedAll = norm.replace(/[^a-z]/g, '');
	const compact2 = squash(strippedAll, 2);
	const compact1 = squash(strippedAll, 1);
	const unsafeJoined = rawTokens
		.filter((t) => !SAFE_WORDS.has(t) && !SAFE_WORDS.has(squash(t, 2)))
		.join('');
	const unsafe2 = squash(unsafeJoined, 2);
	const unsafe1 = squash(unsafeJoined, 1);
	// The whole name run together (for "n i g g e r") only when none of its words is a safe one:
	// otherwise "Spicy boi" and "Niger Delta" matched across the safe word.
	const anySafe = rawTokens.some((t) => SAFE_WORDS.has(t) || SAFE_WORDS.has(squash(t, 2)));

	for (const cat of CATEGORIES) {
		for (const term of cat.terms) {
			if (cat.exact) {
				if (unsafeJoined.includes(term)) return { flagged: true, reason: cat.reason, matched: term };
				continue;
			}
			const s2 = squash(term, 2);
			// Squeezing every double letter catches "niiigger", but a short result matches ordinary
			// words ("coon" → "con" in "icon"), so it's only used while it still has 4 letters.
			const s1 = squash(term, 1).length >= 4 ? squash(term, 1) : s2;
			if (cat.wordOnly) {
				if (rawTokens.some((t) => t === term || squash(t, 1) === s1)) {
					return { flagged: true, reason: cat.reason, matched: term };
				}
				continue;
			}
			if (unsafe2.includes(s2) || unsafe1.includes(s1)) {
				return { flagged: true, reason: cat.reason, matched: term };
			}
			if (term.length >= 4 && !anySafe && (compact2.includes(s2) || compact1.includes(s1))) {
				return { flagged: true, reason: cat.reason, matched: term };
			}
		}
	}
	return { flagged: false, reason: null, matched: null };
}

export function hasBadWord(name: string): boolean {
	return checkDisplayName(name).flagged;
}

export function maskDisplayName(name: string): string {
	return checkDisplayName(name).flagged ? '***' : name;
}

/**
 * Someone's name as shown to others: your own is never masked, and one the meeting point already
 * checked (`nameChecked`, it knows the owner's Name whitelist) is shown as it came.
 */
export function shownName(person: { name: string; me?: boolean; mine?: boolean; nameChecked?: boolean }): string {
	return person.me || person.mine || person.nameChecked ? person.name : maskDisplayName(person.name);
}
