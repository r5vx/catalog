/**
 * Text as a search compares it: no accents, small letters, and only letters and numbers, so what
 * people type finds what it's really called ("pokemon" → Pokémon, "wall e" → WALL·E, "romeo juliet"
 * → Romeo + Juliet). Other alphabets are kept as they are.
 *
 * The library's SQL has it too, as search_key() (src/lib/server/db/index.ts).
 */
export const searchKey = (text: string | null | undefined): string =>
	(text ?? '')
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\p{M}]+/gu, '');

/** The words of a text, without accents or signs, between spaces: " spider man no way home ". */
const spaced = (text: string): string =>
	` ${text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()} `;

/**
 * How well a name fits what was typed, best first: 0 = it starts with it or has it as whole words,
 * 1 = one of its words starts with it, 2 = it's somewhere inside, 3 = not in the name at all.
 */
export function nameRank(name: string, typed: string): number {
	const [title, words] = [spaced(name), spaced(typed)];
	if (!words.trim()) return 0;
	if (title.includes(words) || title.startsWith(words.trimEnd())) return 0;
	if (title.includes(words.trimEnd())) return 1;
	return nameMatches(name, typed) ? 2 : 3;
}

/** Whether `name` has what was typed, as written or as searchKey compares it. Nothing typed fits everything. */
export function nameMatches(name: string, typed: string): boolean {
	const text = typed.trim();
	if (!text || name.toLowerCase().includes(text.toLowerCase())) return true;
	const key = searchKey(text);
	return key !== '' && searchKey(name).includes(key);
}

/** Whether every word typed is somewhere in the text ("lakers nba" finds "NBA: Lakers vs Suns"). */
export const hasEveryWord = (text: string, typed: string): boolean => typed.split(/\s+/).every((word) => nameMatches(text, word));
