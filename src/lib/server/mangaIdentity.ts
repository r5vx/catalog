import { mangaTitleKey } from '../manga';
import { pickHomeLogo, type TmdbLogo } from '../homeBackdrop';

type Adaptation = { id: number; title?: { english?: string; romaji?: string }; startDate?: { year?: number } };
export function baseMangaAdaptation(names: string[], adaptations: Adaptation[]) {
	const exact = new Set(names.map(mangaTitleKey));
	return adaptations.filter(item => [item.title?.english, item.title?.romaji].some(name => name && exact.has(mangaTitleKey(name))))
		.sort((a, b) => (a.startDate?.year ?? Infinity) - (b.startDate?.year ?? Infinity))[0];
}

// TMDB logo galleries don't label seasons or arcs. Pin reviewed base logos for mixed galleries.
const reviewedBaseLogos: Record<number, { tmdb: number; file: string }> = {
	21: { tmdb: 37854, file: '/9F7daAmibx8ZHTE17CdM5FAwiHE.png' },
	269: { tmdb: 30984, file: '/21zm3sP3j6rmpbZR3j0quusRe6h.png' },
	115230: { tmdb: 97860, file: '/knLSj4alqkHpmkNgy1DxTJvxSdV.png' },
	137822: { tmdb: 131041, file: '/frZHsrVO7BjhfoHeWRBebKTU5u7.png' },
	151807: { tmdb: 127532, file: '/4CcPZUV1jIzDQ1yG5Amg9j7lyoW.png' }
};

export function baseAdaptationLogo(anilist: number, tmdb: number, _seasons: number | undefined, logos: TmdbLogo[]) {
	const reviewed = reviewedBaseLogos[anilist];
	if (reviewed) return reviewed.tmdb === tmdb ? pickHomeLogo(logos.filter(logo => logo.file_path === reviewed.file)) : null;
	return pickHomeLogo(logos);
}

export function localizedManga(id: number, rows: {
	id: string;
	attributes: { links?: { al?: string }; title: Record<string, string>; altTitles?: Record<string, string>[] };
	relationships?: { type: string; attributes?: { locale?: string; fileName?: string } }[];
}[]) {
	const match = rows.find(row => row.attributes.links?.al === String(id));
	if (!match) return null;
	const title = match.attributes.title.en || match.attributes.altTitles?.find(name => name.en)?.en;
	const cover = match.relationships?.find(row => row.type === 'cover_art' && row.attributes?.locale === 'en')?.attributes?.fileName;
	return { id: match.id, title, cover: cover ? mangaDexCover(match.id, cover, '512') : undefined };
}

/** MangaDex covers are only valid through Catalog's proxy: hotlinked image requests get HTML back. */
export const mangaDexCover = (id: string, file: string, size: '256' | '512' = '256') =>
	`/api/manga/cover?id=${encodeURIComponent(id)}&file=${encodeURIComponent(file)}&size=${size}`;

const MANGA_DEX_COVER = /^https:\/\/uploads\.mangadex\.org\/covers\/([0-9a-f-]{36})\/(.+?)(?:\.(256|512)\.jpg)?$/i;
/**
 * Old library/list rows and cached metadata kept MangaDex's direct cover addresses. Those are
 * now an anti-hotlink HTML response, so turn them back into Catalog's proxied (and cached) URL
 * when reading them. Other sites' covers are left alone.
 */
export function catalogMangaCover(url?: string | null): string | undefined {
	if (!url) return undefined;
	const match = MANGA_DEX_COVER.exec(url);
	if (!match) return url;
	let file = match[2];
	try {
		file = decodeURIComponent(file);
	} catch {}
	const size = match[3] === '512' ? '512' : '256';
	return `/api/manga/cover?id=${match[1]}&file=${encodeURIComponent(file)}&size=${size}`;
}
