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

export function pickHomeBackdrop(images: TmdbBackdrop[], current: string | null) {
	const wide = (image: TmdbBackdrop) => image.width >= 1280 && Math.abs(image.width / image.height - 16 / 9) < .16;
	const currentPath = current ? tmdbBackdrop.exec(current)?.[1] : undefined;
	if (images.some((image) => image.file_path === currentPath && wide(image))) return null;
	const best = images.filter((image) => wide(image) && /^\/[^/?#]+$/.test(image.file_path))
		.sort((a, b) => Number(b.iso_639_1 === null) - Number(a.iso_639_1 === null)
			|| b.vote_average - a.vote_average || b.vote_count - a.vote_count || b.width - a.width)[0];
	return best ? `https://image.tmdb.org/t/p/w1280${best.file_path}` : null;
}
