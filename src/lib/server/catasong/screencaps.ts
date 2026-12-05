import { filmWords } from './filmSearch.ts';

const SITE = 'https://movie-screencaps.com';
export const SCREENCAPS_CREDIT = 'Movie Screencaps';
export type Gallery = { url: string; name: string; year: number };

let active = 0;
const waiting: (() => void)[] = [];

export async function capsRequest<T>(work: () => Promise<T>): Promise<T> {
	if (active < 2) active++;
	else await new Promise<void>((resolve) => waiting.push(resolve));
	try {
		return await work();
	} finally {
		const next = waiting.shift();
		if (next) next();
		else active--;
	}
}

const getText = (url: string, strict = false) => capsRequest(async () => {
	const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
	if (!response.ok) {
		await response.body?.cancel();
		if (strict && response.status !== 404 && response.status !== 410) throw new Error('Movie Screencaps request failed');
		return null;
	}
	return response.text();
}).catch((error) => {
	if (strict) throw error;
	return null;
});

export function parseCapsIndex(xml: string): Gallery[] {
	return [...xml.matchAll(/<loc>(https:\/\/movie-screencaps\.com\/([a-z0-9-]+)\/)<\/loc>/gi)].flatMap(([, url, slug]) => {
		const film = /^(.*)-((?:18|19|20)\d{2})(?:-(?:4k|1080p|720p|bluray|remastered|extended|v\d+))*$/i.exec(slug);
		return film ? [{ url, name: film[1].replaceAll('-', ' '), year: Number(film[2]) }] : [];
	});
}

export async function loadCapsIndex(): Promise<Gallery[] | null> {
	const root = await getText(SITE + '/sitemap_index.xml');
	const maps = [...new Set(root?.match(/https:\/\/movie-screencaps\.com\/post-sitemap\d*\.xml(?=<\/loc>)/g) ?? [])];
	if (!maps.length || maps.length > 10) return null;
	const lists = await Promise.all(maps.map((url) => getText(url)));
	if (lists.some((list) => !list?.includes('<urlset'))) return null;
	const edition = (entry: Gallery) => !entry.url.endsWith(`-${entry.year}/`);
	const entries = lists.flatMap((list) => parseCapsIndex(list!)).sort((a, b) => Number(edition(a)) - Number(edition(b)) || a.url.length - b.url.length);
	const editions = new Map<string, Gallery>();
	for (const entry of entries) {
		const key = `${filmWords(entry.name)}|${entry.year}`;
		if (!editions.has(key)) editions.set(key, entry);
	}
	return [...editions.values()];
}

export const isCapsFrame = (url: string) => /^https:\/\/i0\.wp\.com\/(?:imgs?|caps)\.screencaps\.us\/[\w%./-]+\/full\/[\w%.-]+\.jpe?g\?ssl=1$/i.test(url);

export function parseCapsPage(html: string, gallery: Gallery) {
	const heading = html.match(/<h1\b[^>]*\bentry-title\b[^>]*>([^<]+)/i)?.[1]
		.replace(/&#(x[\da-f]+|\d+);|&(amp|quot|apos|rsquo|nbsp);/gi, (entity, code, name) => {
			if (name) return ({ amp: '&', quot: '"', apos: "'", rsquo: '’', nbsp: ' ' } as Record<string, string>)[name] ?? entity;
			const value = /^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code);
			return value <= 0x10ffff ? String.fromCodePoint(value) : entity;
		});
	const film = heading?.match(/^(.+?)\s+\(((?:18|19|20)\d{2})\)/);
	const pages = [...html.matchAll(/href="([^"]+)"/g)].reduce((last, [, href]) => {
		const page = href.startsWith(gallery.url + 'page/') && /^(\d+)\/?$/.exec(href.slice(gallery.url.length + 5));
		return page ? Math.max(last, Math.min(500, Number(page[1]))) : last;
	}, 1);
	const frames = [...new Set([...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href).filter(isCapsFrame))];
	return { title: film?.[1] ?? '', year: Number(film?.[2]), pages, frames };
}

export const capsMatches = (entry: { year: number; title: string }, names: string[], year: number | null) =>
	Boolean(year && Math.abs(entry.year - year) <= 1 && names.some((name) => filmWords(name) === filmWords(entry.title)));

export async function capsGallery(gallery: Gallery, strict = false) {
	const html = await getText(gallery.url, strict);
	if (!html) return null;
	const first = parseCapsPage(html, gallery);
	if (!first.title || !first.frames.length) return null;
	return {
		title: first.title, year: first.year,
		async frames() {
			const pages = [...new Set([0.2, 0.5, 0.8].map((part) => Math.max(1, Math.round(part * first.pages))))];
			const groups = await Promise.all(pages.map(async (page) => {
				if (page === 1) return first.frames;
				const more = await getText(gallery.url + 'page/' + page, strict);
				return more ? parseCapsPage(more, gallery).frames : [];
			}));
			return groups.some((frames) => !frames.length) ? [] : [...new Set(groups.flat())];
		}
	};
}
