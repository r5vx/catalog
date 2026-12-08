const tmdbBackdrop = /^https:\/\/image\.tmdb\.org\/t\/p\/w1280(\/[^/?#]+)$/;

export function largeHomeBackdrop(url: string) {
	const match = tmdbBackdrop.exec(url);
	return match ? `https://image.tmdb.org/t/p/original${match[1]}` : undefined;
}

export type TmdbBackdrop = {
	file_path: string;
	width: number;
	height: number;
	iso_639_1: string | null;
	vote_average: number;
	vote_count: number;
};

export type TmdbLogo = {
	file_path: string;
	width: number;
	height: number;
	iso_639_1: string | null;
	vote_average: number;
	vote_count: number;
};

export function pickHomeBackdrop(images: TmdbBackdrop[], current: string | null) {
	const wide = (image: TmdbBackdrop) => image.width >= 1280 && Math.abs(image.width / image.height - 16 / 9) < .16;
	const candidates = images.filter((image) => wide(image) && /^\/[^/?#]+$/.test(image.file_path));
	if (!candidates.length) return null;
	// Prefer clean textless backdrops (iso_639_1 === null) and 4K (>= 3000px) over 1080p over 720p.
	const resTier = (w: number) => (w >= 3000 ? 2 : w >= 1920 ? 1 : 0);
	const best = [...candidates].sort((a, b) =>
		Number(b.iso_639_1 === null) - Number(a.iso_639_1 === null)
		|| resTier(b.width) - resTier(a.width)
		|| b.vote_average - a.vote_average
		|| b.vote_count - a.vote_count
		|| b.width - a.width
	)[0];
	if (!best) return null;
	const currentPath = current ? tmdbBackdrop.exec(current)?.[1] : undefined;
	if (currentPath && best.file_path === currentPath) return null;
	return `https://image.tmdb.org/t/p/w1280${best.file_path}`;
}

/** Pick the cleanest official transparent title logo from TMDB /images (English preferred, full original res). */
export function pickHomeLogo(logos: TmdbLogo[] | undefined) {
	if (!logos?.length) return null;
	const valid = logos.filter((l) => /^\/[^/?#]+\.(png|svg)$/i.test(l.file_path) && l.width >= 200);
	if (!valid.length) return null;
	const rankLang = (lang: string | null) => (lang === 'en' ? 2 : lang === null ? 1 : 0);
	const best = [...valid].sort((a, b) =>
		rankLang(b.iso_639_1) - rankLang(a.iso_639_1)
		|| b.vote_count - a.vote_count
		|| b.vote_average - a.vote_average
		|| b.width - a.width
	)[0];
	return best ? `https://image.tmdb.org/t/p/original${best.file_path}` : null;
}
