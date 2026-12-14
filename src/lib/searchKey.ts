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

/** Whether `name` has what was typed, as written or as searchKey compares it. Nothing typed fits everything. */
export function nameMatches(name: string, typed: string): boolean {
	const text = typed.trim();
	if (!text || name.toLowerCase().includes(text.toLowerCase())) return true;
	const key = searchKey(text);
	return key !== '' && searchKey(name).includes(key);
}
