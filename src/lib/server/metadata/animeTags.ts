/**
 * AniList's descriptive tags (Isekai, Time Skip, Female Protagonist…) for anime, including the
 * many TMDB knows by another name or spelling. The broad genres are already stored as plain genre
 * tags; these are what let the library filter by what an anime really is.
 */
import { askAniList } from './anilistNodes';
import { normalizeTitle, withoutQualifier } from './types';

export type AniListTag = {
	name?: string | null;
	rank?: number | null;
	isGeneralSpoiler?: boolean | null;
	isMediaSpoiler?: boolean | null;
};

export type AnimeTag = { name: string; kind: 'tag' };

export type AniListSearchMedia = {
	id?: number;
	title?: { english?: string | null; romaji?: string | null; native?: string | null } | null;
	synonyms?: (string | null)[] | null;
	startDate?: { year?: number | null } | null;
	format?: string | null;
	tags?: AniListTag[] | null;
};

const SEARCH_QUERY = `query ($search: String) {
	Page(perPage: 10) {
		media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
			id
			title { english romaji native }
			synonyms
			startDate { year }
			format
			tags { name rank isGeneralSpoiler isMediaSpoiler }
		}
	}
}`;

/**
 * The useful ones only: spoilers and vague (low-ranked) tags left out, the twenty strongest kept.
 * Names already on the title as genres or studios can be left out with `exclude`.
 */
export function descriptiveAnimeTags(raw: AniListTag[] | null | undefined, exclude: Iterable<string> = []): AnimeTag[] {
	const seen = new Set<string>();
	for (const name of exclude) {
		const key = String(name).trim().toLowerCase();
		if (key) seen.add(key);
	}
	const described = (raw ?? [])
		.filter((tag) => {
			if (!tag || typeof tag.name !== 'string' || !tag.name.trim()) return false;
			if (tag.isGeneralSpoiler || tag.isMediaSpoiler) return false;
			return Number(tag.rank) >= 50;
		})
		.sort((a, b) => Number(b.rank) - Number(a.rank));
	const tags: AnimeTag[] = [];
	for (const tag of described) {
		if (tags.length >= 20) break;
		const name = String(tag.name).trim();
		const key = name.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		tags.push({ name, kind: 'tag' });
	}
	return tags;
}

/** Every spelling of a name worth comparing by: normalized, without spaces, and without a leading "the". */
function nameForms(names: (string | null | undefined)[] | null | undefined): Set<string> {
	const forms = new Set<string>();
	const add = (value: string) => {
		if (value) forms.add(value);
	};
	for (const raw of names ?? []) {
		if (typeof raw !== 'string' || !raw.trim()) continue;
		const plain = normalizeTitle(withoutQualifier(raw));
		if (!plain) continue;
		add(plain);
		add(plain.replace(/ /g, ''));
		if (plain.startsWith('the ')) {
			const rest = plain.slice(4);
			add(rest);
			add(rest.replace(/ /g, ''));
		}
	}
	return forms;
}

/**
 * The AniList entry for a TMDB anime: one of its names matches exactly (after punctuation, accents and
 * "(TV)" are ignored — "DAN DA DAN" / "Dandadan", "Monogatari" / "Bakemonogatari" by its synonym),
 * the year is within one, and a film prefers a film while a series prefers a series. Null when none
 * is that close; guessing another season or a same-named film is worse than having no tags.
 */
export function bestAniListMatch(
	media: AniListSearchMedia[] | null | undefined,
	names: string[],
	year: number | null,
	movie = false
): AniListSearchMedia | null {
	const wanted = nameForms(names);
	if (!wanted.size) return null;
	const named = (media ?? []).filter((one) => {
		if (!one) return false;
		const have = nameForms([one.title?.english, one.title?.romaji, one.title?.native, ...(one.synonyms ?? [])]);
		let same = false;
		for (const form of wanted) {
			if (have.has(form)) {
				same = true;
				break;
			}
		}
		if (!same) return false;
		const theirYear = one.startDate?.year;
		if (year == null || theirYear == null) return true;
		return Math.abs(theirYear - year) <= 1;
	});
	if (!named.length) return null;
	// A film can be a TV film/OVA on AniList (Frozen Bond is under Re:ZERO's OVAs), but not a series;
	// a series is likewise not a film. No compatible kind is better than another show's tags.
	const sameKind = named.filter((one) => {
		const format = one.format ?? '';
		if (movie) return format === 'MOVIE' || format === 'OVA' || format === 'SPECIAL' || format === 'ONA';
		return format === 'TV' || format === 'TV_SHORT' || format === 'ONA' || format === 'OVA' || format === 'SPECIAL';
	});
	if (!sameKind.length) return null;
	const yearGap = (one: AniListSearchMedia) => {
		const theirYear = one.startDate?.year;
		return year != null && theirYear != null ? Math.abs(theirYear - year) : 99;
	};
	const formatRank = (one: AniListSearchMedia) => {
		const format = one.format ?? '';
		if (movie) return format === 'MOVIE' ? 0 : format === 'OVA' || format === 'SPECIAL' ? 1 : 2;
		return format === 'TV' || format === 'TV_SHORT' ? 0 : format === 'ONA' || format === 'OVA' ? 1 : format === 'SPECIAL' ? 2 : 3;
	};
	return [...sameKind].sort((a, b) => yearGap(a) - yearGap(b) || formatRank(a) - formatRank(b))[0] ?? null;
}

function searchNames(names: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of names) {
		if (typeof raw !== 'string' || !raw.trim()) continue;
		const key = normalizeTitle(withoutQualifier(raw));
		if (!key || seen.has(key)) continue;
		seen.add(key);
		out.push(raw.trim());
	}
	return out;
}

/**
 * AniList's descriptive tags for a TMDB anime (the library's own source for anime is usually TMDB),
 * matched by its name, alternative names and year. `null` when AniList couldn't be asked (so it can
 * be tried again later); `[]` when it answered and there is no sure match.
 */
export async function animeTagsForTmdb(names: string[], year: number | null, movie = false): Promise<AnimeTag[] | null> {
	const terms = searchNames(names).slice(0, 2);
	if (!terms.length) return [];
	for (const search of terms) {
		const answer = await askAniList<{ Page?: { media?: AniListSearchMedia[] } | null }>(SEARCH_QUERY, { search }, { ms: 10_000 });
		if (!answer?.Page || !Array.isArray(answer.Page.media)) return null;
		const found = bestAniListMatch(answer.Page.media, names, year, movie);
		if (found) return descriptiveAnimeTags(found.tags);
	}
	return [];
}
