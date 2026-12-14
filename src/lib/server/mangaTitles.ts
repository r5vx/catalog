/**
 * The best-known manga, manhwa and manhua by name, so a search for everything has them at once among
 * the films and shows. The list comes with Catalog (manga-titles.json, about 5,000, made by
 * scripts/manga-titles.mjs): asking a manga site with every letter typed made each search wait for it
 * (4.15.0 to 4.16.0). The rarer ones are asked for once you stop typing (routes/browse).
 *
 * It also has what MangaDex keeps from a search without 18+ though it's an ordinary series: searching
 * Manga & Webtoons for Berserk or Vagabond found neither.
 */
import { mangaHref, type MangaBrowseCard } from '$lib/manga';
import { hasEveryWord } from './metadata';
import { normalizeTitle } from './metadata/types';

/** [names (the shown one first), year, kind, AniList number, MangaDex number, cover, fame from 0 to 100, 1 for 18+ only]. */
type Row = [string[], number, string, number, string, string, number, 0 | 1];
type Known = { row: Row; names: string[] };

let list: Promise<Known[]> | null = null;
const known = () =>
	(list ??= import('./manga-titles.json').then(({ default: rows }) => (rows as Row[]).map((row) => ({ row, names: row[0].map(normalizeTitle).filter(Boolean) }))));

/** Read ahead of the first search (a moment's work). */
export const warmMangaTitles = () => void known().catch(() => {});

const plain = (name: string) => name.replace(/^(the|a|an) /, '').replace(/ /g, '');

/**
 * How well a manga's names fit what was typed, as films' do: 3 it's the name, 2 it starts with it, 1 it's
 * in it, 0 not at all. Stricter than theirs, which TMDB already picked: here every one of 4,000 is tried.
 *   - Whole words, or the start of one once there are four letters ("her" isn't Hero Without a Class).
 *   - Its other names count for less, and only in whole words: "nana" isn't Nanatsu no Taizai, nor "up"
 *     Solo Leveling (once "Only I Level Up").
 */
function fit(typed: string, [shown, ...others]: string[]): number {
	const short = typed.length < 4;
	const starts = (name: string) => `${name} `.startsWith(`${typed} `);
	const holds = (name: string) => ` ${name} `.includes(` ${typed} `);
	if (shown === typed || plain(shown) === plain(typed)) return 3;
	if (starts(shown) || (!short && plain(shown).startsWith(plain(typed)))) return 2;
	if (others.some((name) => name === typed || plain(name) === plain(typed))) return 2;
	if (holds(shown) || shown.startsWith(typed) || (!short && (` ${shown}`.includes(` ${typed}`) || hasEveryWord(shown, typed)))) return 1;
	if (short) return 0;
	return others.some(starts) ? 1.5 : others.some((name) => holds(name) || hasEveryWord(name, typed)) ? 0.5 : 0;
}

/** `match`: how well its names fit (3 to 0.5); `popularity`: from 0 to 1, on the scale films and shows are on. */
export type MangaMatch = { card: MangaBrowseCard; match: number; popularity: number };

/** Those that fit what was typed, the best and best known first. `adult`: Browse's 18+ switch. */
export async function mangaMatches(query: string, { adult = false, most = 16 } = {}): Promise<MangaMatch[]> {
	const typed = normalizeTitle(query);
	if (typed.length < 2) return [];
	// (Two or three letters fit a great many: a few, not a page of them.)
	if (typed.length < 4) most = Math.min(most, 6);
	const found: { row: Row; match: number }[] = [];
	for (const { row, names } of await known()) {
		if (row[7] && !adult) continue;
		const match = names.length ? fit(typed, names) : 0;
		if (match) found.push({ row, match });
	}
	return found
		.sort((a, b) => b.match * 50 + b.row[6] - (a.match * 50 + a.row[6]))
		.slice(0, most)
		.map(({ row: [names, year, kind, anilist, id, cover, fame], match }) => ({
			match,
			popularity: fame / 100,
			card: {
				key: anilist ? `manga:${anilist}` : `manga:md:${id}`,
				source: 'manga',
				href: mangaHref(names[0], year || undefined, undefined, undefined, undefined, anilist || undefined),
				title: names[0],
				year: year || undefined,
				kind,
				posterUrl: cover ? `/api/manga/cover?id=${id}&file=${encodeURIComponent(cover)}&size=256` : undefined,
				fallback: cover ? `/api/manga/cover?id=${id}&file=${encodeURIComponent(cover)}&size=512` : undefined
			}
		}));
}
