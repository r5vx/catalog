/**
 * What people wrote about a title elsewhere, for "From the web" under the comments (CommentsSection.svelte): films and
 * shows from IMDb and TMDB, anime and manga from AniList and MyAnimeList. Always by the title's number there; by its
 * name only when it has none, and then only one with the same name and year. (Another film of the same name had its
 * reviews shown here, and an ordinary show an anime's.)
 */
import { searchKey } from '$lib/searchKey';
import { remembered } from './kept';
import { askAniList } from './metadata/anilistNodes';
import { jikan } from './metadata/jikan';
import { malIdOf } from './metadata/music';
import { tmdbGet } from './metadata/tmdb';
import { plainWriting } from './plainWriting';

export interface WebReview {
	id: string;
	author: string;
	avatar: string | null;
	/** Out of ten. */
	rating: number | null;
	body: string;
	spoiler: boolean;
	/** When it was written (0: not known). */
	at: number;
	source: string;
	url?: string;
	/** Likes, where the site has them. */
	votes?: number;
	replies?: WebReview[];
}

type Written = { id: string | number; author?: string; avatar?: string | null; rating?: number | null; words: string; spoiler?: boolean; at?: number; url?: string };

/** One review as the page shows it; nothing when it has no words. */
function reviewFrom(source: string, { id, author, avatar, rating, words, spoiler, at, url }: Written): WebReview[] {
	const body = plainWriting(words).slice(0, 1800);
	if (!body) return [];
	return [{ id: `${source}:${id}`, author: author || source, avatar: avatar || null, rating: rating && rating >= 1 && rating <= 10 ? rating : null, body, spoiler: Boolean(spoiler), at: at || 0, source, url }];
}

/** Two sites' reviews by turns, so both are among the first. */
export const byTurns = (a: WebReview[], b: WebReview[]) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter(Boolean);

const sameName = (names: (string | null | undefined)[], wanted: (string | undefined)[]) =>
	names.some((name) => name && wanted.some((other) => other && searchKey(other) === searchKey(name)));

/* ------------------------------------------------------------ films and shows */

type ImdbReview = {
	id?: string; author?: { nickName?: string }; authorRating?: number; submissionDate?: string; spoiler?: boolean;
	summary?: { originalText?: string }; text?: { originalText?: { plainText?: string } };
};
type ImdbTitle = {
	titleText?: { text?: string }; originalTitleText?: { text?: string } | null; releaseYear?: { year?: number } | null; titleType?: { id?: string };
	reviews?: { edges?: { node?: ImdbReview }[] };
};
const IMDB_REVIEWS = 'reviews(first:25){edges{node{id author{nickName} authorRating submissionDate spoiler summary{originalText} text{originalText{plainText}}}}}';

async function askImdb<T>(query: string, variables: object): Promise<T | null> {
	try {
		const response = await fetch('https://caching.graphql.imdb.com/', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
				'x-imdb-client-name': 'imdb-web-next'
			},
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(4000)
		});
		return response.ok ? (((await response.json()) as { data?: T }).data ?? null) : null;
	} catch {
		return null;
	}
}

type TmdbReview = {
	id: string; author?: string; content?: string; created_at?: string; url?: string;
	author_details?: { username?: string; avatar_path?: string | null; rating?: number | null };
};
type TmdbTitle = {
	title?: string; original_title?: string; release_date?: string;
	name?: string; original_name?: string; first_air_date?: string;
	original_language?: string; genres?: { id: number }[];
	external_ids?: { imdb_id?: string | null };
	reviews?: { results?: TmdbReview[]; total_pages?: number };
};

const ANIMATION = 16;

async function ofFilmOrShow(kind: 'movie' | 'tv', id: string): Promise<WebReview[]> {
	const found = await tmdbGet<TmdbTitle>(`/${kind}/${id}`, { append_to_response: 'external_ids,reviews' });
	if (!found) return [];
	const names = [found.title ?? found.name, found.original_title ?? found.original_name];
	const year = Number((found.release_date ?? found.first_air_date ?? '').slice(0, 4));

	const fromImdb = async () => {
		const number = found.external_ids?.imdb_id;
		let title: ImdbTitle | null | undefined;
		if (number) title = (await askImdb<{ title?: ImdbTitle }>(`query($id:ID!){title(id:$id){${IMDB_REVIEWS}}}`, { id: number }))?.title;
		else if (year) {
			// (A new film: TMDB doesn't know its number there yet.)
			type Search = { mainSearch?: { edges?: { node?: { entity?: ImdbTitle } }[] } };
			const search = await askImdb<Search>(
				`query($name:String!){mainSearch(first:6,options:{searchTerm:$name,type:TITLE}){edges{node{entity{... on Title{titleText{text} originalTitleText{text} releaseYear{year} titleType{id} ${IMDB_REVIEWS}}}}}}}`,
				{ name: names[0] }
			);
			title = search?.mainSearch?.edges?.map((edge) => edge.node?.entity).find((one) =>
				one && sameName([one.titleText?.text, one.originalTitleText?.text], names)
				&& Math.abs((one.releaseYear?.year ?? 0) - year) <= 1
				&& /series$/i.test(one.titleType?.id ?? '') === (kind === 'tv'));
		}
		return (title?.reviews?.edges ?? []).flatMap(({ node }) => node?.id ? reviewFrom('IMDb', {
			id: node.id,
			author: node.author?.nickName,
			rating: node.authorRating,
			words: [node.summary?.originalText?.trim(), node.text?.originalText?.plainText?.trim()].filter(Boolean).join('\n\n'),
			spoiler: node.spoiler,
			at: Date.parse(node.submissionDate ?? ''),
			url: `https://www.imdb.com/review/${node.id}/`
		}) : []);
	};

	const fromTmdb = async () => {
		const more = (found.reviews?.total_pages ?? 1) > 1 ? await tmdbGet<{ results?: TmdbReview[] }>(`/${kind}/${id}/reviews`, { page: '2' }) : null;
		return [...(found.reviews?.results ?? []), ...(more?.results ?? [])].flatMap((one) => {
			const picture = one.author_details?.avatar_path;
			return reviewFrom('TMDB', {
				id: one.id,
				author: one.author || one.author_details?.username,
				avatar: picture && (picture.startsWith('/http') ? picture.slice(1) : `https://image.tmdb.org/t/p/w92${picture}`),
				rating: one.author_details?.rating,
				words: one.content ?? '',
				at: Date.parse(one.created_at ?? ''),
				url: one.url
			});
		});
	};

	const reviews = byTurns(...(await Promise.all([fromImdb(), fromTmdb()])));
	// (An anime nobody wrote about there: people do on MyAnimeList.)
	const anime = found.original_language === 'ja' && found.genres?.some((genre) => genre.id === ANIMATION);
	return reviews.length || !anime ? reviews : fromMal('anime', await malIdOf({ source: 'tmdb', sourceId: id, title: names[0] ?? '', year: String(year || '') }));
}

/* ------------------------------------------------------------ anime and manga */

async function fromMal(media: 'anime' | 'manga', number: number | null): Promise<WebReview[]> {
	if (!number) return [];
	type Review = { mal_id: number; review?: string; score?: number; date?: string; url?: string; is_spoiler?: boolean; user?: { username?: string; images?: { jpg?: { image_url?: string } } } };
	const answer = await jikan<{ data?: Review[] }>(`${media}/${number}/reviews`, 4000);
	return (answer?.data ?? []).slice(0, 15).flatMap((one) => reviewFrom('MyAnimeList', {
		id: one.mal_id,
		author: one.user?.username,
		avatar: one.user?.images?.jpg?.image_url,
		rating: one.score,
		words: one.review ?? '',
		spoiler: one.is_spoiler,
		at: Date.parse(one.date ?? ''),
		url: one.url
	}));
}

/** By its number on AniList, or a manga known by name only. */
async function ofAnimeOrManga(media: 'anime' | 'manga', number: number, name: string): Promise<WebReview[]> {
	type Review = { id: number; summary?: string; body?: string; score?: number; createdAt?: number; user?: { name?: string; avatar?: { medium?: string } } };
	type Media = { idMal: number | null; title: Record<string, string | null>; synonyms?: string[]; reviews?: { nodes?: Review[] } };
	const found = (await askAniList<{ Media?: Media | null }>(
		`query($id:Int,$name:String){Media(id:$id,search:$name,type:${media.toUpperCase()}){idMal title{romaji english native} synonyms reviews(sort:RATING_DESC,perPage:20){nodes{id summary body score createdAt user{name avatar{medium}}}}}}`,
		number ? { id: number } : { name },
		{ ms: 6000 }
	))?.Media;
	if (!found || !(number || sameName([...Object.values(found.title), ...(found.synonyms ?? [])], [name]))) return [];
	const reviews = (found.reviews?.nodes ?? []).flatMap((one) => reviewFrom('AniList', {
		id: one.id,
		author: one.user?.name,
		avatar: one.user?.avatar?.medium,
		rating: one.score && Math.max(1, Math.round(one.score / 10)),
		words: one.summary || one.body || '',
		at: (one.createdAt ?? 0) * 1000,
		url: `https://anilist.co/review/${one.id}`
	}));
	return byTurns(reviews, await fromMal(media, found.idMal));
}

/** Kept half an hour; none found is asked about again (a site may not have answered). */
const ask = remembered(async (key: string) => {
	const [kind, id, ...name] = key.split('|');
	const reviews = await (kind === 'movie' || kind === 'tv'
		? ofFilmOrShow(kind, id)
		: ofAnimeOrManga(kind === 'manga' ? 'manga' : 'anime', Number(id) || 0, name.join('|')));
	if (!reviews.length) throw new Error('none');
	return reviews;
}, 30 * 60_000);

/** `id`: TMDB's number for a film or a show ('movie', 'tv'), AniList's for 'anime' and 'manga' ('' for a manga known by `name` only). */
export function webReviews(kind: string, id: string, name: string): Promise<WebReview[]> {
	const known = /^\d+$/.test(id);
	if (!/^(movie|tv|anime|manga)$/.test(kind) || !(known || (kind === 'manga' && name))) return Promise.resolve([]);
	return ask(`${kind}|${id}|${known ? '' : name.split(' · ')[0].trim()}`).catch(() => []);
}
