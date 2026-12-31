/**
 * Teams' and clubs' names as plain words, so the same one is recognized however a site writes it:
 * "KK Šenčur" and "Sencur", "Al-Hussein" and "Al Hussein", "Boise St." and "Boise State".
 */

/** Letters that don't come apart into a plain one and its accent. */
const OWN_LETTERS: Record<string, string> = { ł: 'l', ø: 'o', ı: 'i', đ: 'd', ð: 'd', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th' };

/** Small letters without accents: "Türk Łódź" → "turk lodz". */
export const plainLetters = (text: string) =>
	text
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[łøıđðæœßþ]/g, (letter) => OWN_LETTERS[letter]);

/** What many clubs have in their names and sites leave out. */
const CLUB_WORDS = new Set('fc sc cf afc ac bc bk kk cd ud ss as fk sk bm club de the'.split(' '));

/** Cities some sites write as they're called there. */
const IN_ENGLISH: Record<string, string> = {
	koln: 'cologne', munchen: 'munich', nurnberg: 'nuremberg', hannover: 'hanover', wien: 'vienna', praha: 'prague',
	milano: 'milan', beograd: 'belgrade', warszawa: 'warsaw', kobenhavn: 'copenhagen'
};

/** "FC St. Pauli" → "saint pauli", "Ohio St." → "ohio state", "1. FC Köln" → "1 cologne", "Texas A&M" → "texas a&m". */
export function plainTeam(name: string): string {
	const all = plainLetters(name)
		.replace(/['’`´.]/g, '')
		.replace(/[^\p{L}\p{N}&]+/gu, ' ')
		.trim()
		.split(' ')
		.map((word) => IN_ENGLISH[word] ?? word);
	// (A name that's nothing but such words keeps them: "AS", "BK".)
	const words = all.some((word) => !CLUB_WORDS.has(word)) ? all.filter((word) => !CLUB_WORDS.has(word)) : all;
	if (words.length > 1 && words[0] === 'st') words[0] = 'saint';
	if (words.length > 1 && words.at(-1) === 'st') words[words.length - 1] = 'state';
	return words.join(' ');
}

/** The two sides of "A vs B" (or "A v B", "A @ B", with or without "UFC 310: " before it); null for anything else. */
export function sidesOf(title: string): [string, string] | null {
	const clean = (side: string) => side.replace(/^[^:]*:\s*/, '').replace(/\s*:.*$/, '').trim();
	for (const text of [title, title.replace(/^[^:]*:\s*/, '')]) {
		const sides = text.split(/\s+(?:vs\.?|v\.?|@)\s+/i).map(clean);
		if (sides.length === 2 && sides[0] && sides[1]) return [sides[0], sides[1]];
	}
	return null;
}
