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
	return { id: match.id, title, cover: cover ? mangaDexCover(match.id, cover) : undefined };
}

export const mangaDexCover = (id: string, file: string) =>
	'https://uploads.mangadex.org/covers/' + encodeURIComponent(id) + '/' + encodeURIComponent(file);
