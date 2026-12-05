import { searchWords, titleRank } from '../../gameSearch.ts';

export type Candidate = {
	id: number;
	title: string;
	original_title?: string;
	release_date?: string;
	poster_path?: string | null;
	vote_count?: number;
	adult?: boolean;
	genre_ids?: number[];
	video?: boolean;
	runtime?: number;
};

export type Collection = { id: number; name: string; original_name?: string };

export const filmWords = (name: string) => searchWords(name).replace(/^(?:the|a|an|le|la|les|el|der|die|das) /, '');
const collectionWords = (name: string) => filmWords(name).replace(/ (?:collection|film series)$/, '');

function oneEdit(a: string, b: string): boolean {
	if (a === b || Math.abs(a.length - b.length) > 1) return false;
	if (a.length > b.length) return oneEdit(b, a);
	let i = 0;
	while (i < a.length && a[i] === b[i]) i++;
	if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
	return a.slice(i + 1) === b.slice(i + 1) ||
		(a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function nearCollection(needle: string, name: string): boolean {
	const a = needle.split(' '), b = name.split(' ');
	if (a.length < 2 || a.length !== b.length) return false;
	const different = a.map((word, i) => ({ word, other: b[i] })).filter(({ word, other }) => word !== other);
	return different.length === 1 && different[0].word.length >= 4 && oneEdit(different[0].word, different[0].other);
}

type Collections = {
	lookup: (text: string) => Promise<Collection[] | null>;
	members: (id: number) => Promise<Candidate[] | null>;
	aliases?: (id: number) => Promise<string[]>;
};

const titleScore = (needle: string, film: Candidate) => Math.max(titleRank(needle, filmWords(film.title)), titleRank(needle, filmWords(film.original_title ?? '')));
const votes = (film: Candidate) => film.vote_count ?? 0;
const crudeTitle = /fuck|\b(?:shit(?:head|face)?|motherfucker|cunt)\b/i;
const eligible = (film: Candidate, today: string) => Number.isSafeInteger(film.id) && film.id > 0 &&
	!film.adult && Number.isFinite(film.vote_count) && votes(film) > 0 &&
	typeof film.title === 'string' && /\p{L}|\p{N}/u.test(film.title) && !crudeTitle.test(film.title.normalize('NFKC')) &&
	Boolean(film.release_date && /^\d{4}-\d{2}-\d{2}$/.test(film.release_date) && film.release_date <= today);
const smallFormat = (film: Candidate) => Boolean(film.video || film.genre_ids?.some((id) => id === 99 || id === 10770) ||
	(film.runtime && film.runtime < 40));

async function collectionFilms(title: string, needle: string, { lookup, members, aliases }: Collections, direct: Promise<boolean>) {
	const names = (item: Collection) => [collectionWords(item.name), collectionWords(item.original_name ?? '')];
	const match = async (query: string, normalized: string) => {
		const results = (await lookup(query)) ?? [];
		const score = (options: string[]) => Math.max(0, ...options.map((name) => titleRank(normalized, name)));
		const ranked = results.map((item) => ({ item, rank: score(names(item)) }));
		if (aliases && /^\d{2,3}$/.test(normalized)) {
			await Promise.all(ranked.slice(0, 4).filter(({ rank }) => rank < 2).map(async (result) => {
				result.rank = score((await aliases(result.item.id)).map(collectionWords));
			}));
		}
		return ranked.filter(({ rank }) => rank >= 2).sort((a, b) => b.rank - a.rank).map(({ item }) => item);
	};
	let matched = await match(title, needle);
	let remainder = '';
	const words = needle.split(' ');
	if (!matched.length && words.length > 1 && !(await direct)) {
		for (let split = Math.min(2, words.length - 1); split > 0; split--) {
			const prefix = words.slice(0, split).join(' ');
			if (prefix.length < 3) continue;
			matched = await match(prefix, prefix);
			if (matched.length) {
				remainder = words.slice(split).join(' ');
				break;
			}
		}
	}
	if (!matched.length && words.length > 1 && words.length <= 4 && !(await direct)) {
		const tail = words.at(-1)!;
		const retry = tail.length >= 4 ? await lookup(tail) : null;
		matched.push(...(retry ?? []).filter((item) => names(item).some((name) => nearCollection(needle, name))));
	}
	const batches = await Promise.all([...new Map(matched.map((item) => [item.id, item])).values()].slice(0, 2).map(({ id }) => members(id)));
	return batches.some(Boolean) ? batches.flatMap((batch) => (batch ?? []).flatMap((film) => {
		const score = remainder ? titleScore(remainder, film) : 3;
		return score >= 2 ? [{ film, score }] : [];
	})) : null;
}

export function revealTitle(title: string, collection: string | null, aliases: { title: string; iso_3166_1?: string }[] = []) {
	const series = collection ? collectionWords(collection) : '';
	const canonical = searchWords(title);
	if (!series || titleRank(series, canonical) >= 2) return title;
	return aliases.find((alias) => (alias.iso_3166_1 === 'US' || alias.iso_3166_1 === 'GB') &&
		titleRank(series, searchWords(alias.title)) >= 2 && titleRank(canonical, searchWords(alias.title)) >= 2)?.title ?? title;
}

type MoviePage = { results?: Candidate[]; total_pages?: number };

export async function movieSearchPages(lookup: (page: number) => Promise<MoviePage | null>, limit: number): Promise<Candidate[] | null> {
	const first = await lookup(1);
	if (!first) return null;
	const count = Math.max(0, Math.min(limit, first.total_pages ?? 1) - 1);
	const extra = await Promise.all(Array.from({ length: count }, (_, i) => lookup(i + 2)));
	return [first, ...extra].flatMap((page) => page?.results ?? []);
}

export async function filmSearch(query: string, lookup: (query: string, primary?: boolean) => Promise<Candidate[] | null>,
	collections?: Collections, hasFrames?: (film: Candidate) => boolean) {
	const text = query.trim().slice(0, 150);
	if (text.length < 2) return [];
	const year = text.match(/\s+\(?((?:18|19|20)\d{2})\)?$/);
	const title = year ? text.slice(0, year.index).trim() : text;
	const needle = filmWords(title);
	if (!needle) return [];
	const today = new Date().toISOString().slice(0, 10);
	const released = (film: Candidate) => eligible(film, today);
	const score = (film: Candidate) => titleScore(needle, film);
	const primaryWork = lookup(title, true);
	const franchiseWork = collections ? collectionFilms(title, needle, collections,
		primaryWork.then((films) => (films ?? []).some((film) => released(film) && score(film) >= 3 && !smallFormat(film) && votes(film) >= 50))) : null;
	const [primary, literal] = await Promise.all([primaryWork, year && !year[0].includes('(') ? lookup(text) : null]);
	const results = [...(primary ?? []), ...(literal ?? [])];
	const direct = results.some((film) => released(film) && score(film) >= 2);
	const variants = [...new Set([
		/\band\b/i.test(title) ? title.replace(/\band\b/gi, '&') : title.replace(/&/g, 'and'),
		...(!direct ? [needle, needle.replaceAll(' ', '·'), needle.replaceAll(' ', '')] : [])
	])].filter((value) => value && value.toLowerCase() !== title.toLowerCase());
	const all = new Map<number, Candidate>();
	const [extra, franchise] = await Promise.all([Promise.all(variants.map((variant) => lookup(variant))), franchiseWork]);
	if (!franchise?.some(({ film }) => released(film) && score(film) === 4 && votes(film) >= 50) &&
		![results, ...extra].some((batch) => batch?.some((film) => released(film) && score(film) === 4 && votes(film) >= 50))) {
		const alternate = needle === searchWords(title) ? 'the ' + title : title.replace(/^\S+\s+/, '');
		if (alternate && alternate !== title && !variants.includes(alternate)) extra.push(await lookup(alternate));
	}
	if (!primary && !literal && !franchise && !extra.some(Boolean)) return null;
	for (const batch of [results, ...extra, franchise?.map(({ film }) => film)]) {
		for (const film of batch ?? []) {
			if (!released(film)) continue;
			const previous = all.get(film.id);
			all.set(film.id, previous ? { ...film, ...previous, vote_count: Math.max(votes(film), votes(previous)) } : film);
		}
	}
	const full = filmWords(text);
	const literalMatch = (film: Candidate) => year && !year[0].includes('(') &&
		[film.title, film.original_title ?? ''].some((name) => filmWords(name) === full) ? 1 : 0;
	const franchiseRanks = new Map(franchise?.map(({ film, score }) => [film.id, score]));
	return [...all.values()].map((film) => {
		const directRank = score(film);
		const seriesRank = franchiseRanks.get(film.id) ?? 0;
		const relevance = Math.max(directRank, seriesRank);
		const popularity = relevance >= 2 ? 0.8 * Math.min(5, Math.log10(1 + votes(film))) : 0;
		const rank = 3 * relevance + (seriesRank ? 1.3 : 0) + (seriesRank && directRank >= 3 ? 0.35 : 0) +
			popularity + (hasFrames?.(film) ? 0.4 : 0) - (smallFormat(film) ? 2.5 : 0);
		return { film, rank };
	})
		.sort((a, b) =>
			literalMatch(b.film) - literalMatch(a.film) ||
			Number(Boolean(year && b.film.release_date?.startsWith(year[1]))) -
			Number(Boolean(year && a.film.release_date?.startsWith(year[1]))) ||
			b.rank - a.rank)
		.map(({ film }) => ({
			id: film.id,
			title: film.title,
			year: Number(film.release_date?.slice(0, 4)) || null,
			poster: film.poster_path ? 'https://image.tmdb.org/t/p/w92' + film.poster_path : null
		}));
}
