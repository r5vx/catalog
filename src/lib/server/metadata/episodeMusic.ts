import { getOrderCache, saveOrderCache } from '../db/queries';

const origin = 'https://www.seekertune.com';
const text = (value: string) => value.replace(/<[^>]*>/g, '').replace(/&(?:#\d+|amp|quot|apos|nbsp);/g, (entity) => {
	const code = Number(entity.slice(2, -1));
	return entity.startsWith('&#') && code <= 0x10ffff ? String.fromCodePoint(code) :
		({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' }[entity] ?? entity);
}).trim();
const identity = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const slugFor = (title: string) => title.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function songsIn(html: string) {
	return [...html.matchAll(/<li class="song-card"[^>]*>([\s\S]*?)<\/li>/g)].map(([, song]) => ({
		title: text(/class="song-title">([\s\S]*?)<\/h3>/.exec(song)?.[1] ?? ''),
		artist: text(/class="song-artist">([\s\S]*?)<\/p>/.exec(song)?.[1] ?? ''),
		at: /class="song-timestamp"[\s\S]*?<span>(\d{2}:\d{2}:\d{2})<\/span>/.exec(song)?.[1] ?? ''
	})).filter(song => song.title && song.artist);
}

export function filmTracks(html: string, title: string, year: string) {
	const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
	const film = /^(.+) Soundtrack \((\d{4})\): Every Song$/i.exec(text(heading?.[1] ?? ''));
	return film && identity(film[1]) === identity(title) && film[2] === year ? songsIn(html) : [];
}

async function soundtrackPage<T>(key: string, url: string, parse: (html: string) => T[]) {
	type Result = { url: string; tracks: T[] };
	const cached = getOrderCache(key);
	if (cached && Date.now() - cached.at < 86400_000) return cached.value as Result;
	const response = await fetch(url.split('#')[0], { redirect: 'manual', signal: AbortSignal.timeout(7000) });
	if (!response.ok && response.status !== 404 && !(response.status >= 300 && response.status < 400)) throw new Error('Music credit source is unavailable');
	const tracks = response.ok ? parse(await response.text()) : [];
	const result = { url, tracks };
	saveOrderCache(key, result, Date.now());
	return result;
}

export async function filmMusic(title: string, year: string) {
	const slug = slugFor(title);
	if (!slug || !/^\d{4}$/.test(year)) return null;
	return soundtrackPage(`film-music-v1|${slug}|${year}`, `${origin}/movies/${slug}-${year}/`, html => filmTracks(html, title, year));
}

function matchesSeries(html: string, title: string, year: string) {
	for (const [, script] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
		try {
			const data = JSON.parse(script);
			const nodes = Array.isArray(data?.['@graph']) ? data['@graph'] : [data];
			if (nodes.some(node => node?.['@type'] === 'TVSeries' &&
				typeof node.name === 'string' && identity(node.name) === identity(title) &&
				typeof node.datePublished === 'string' && node.datePublished.slice(0, 4) === year)) return true;
		} catch {}
	}
	return false;
}

export function episodeTracks(html: string, title: string, year: string, date: string, season?: number) {
	const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
	const show = /^(.+) Soundtrack(?: Season (\d+))? \((\d{4})\) Guide$/i.exec(text(heading?.[1] ?? ''));
	if (!show || identity(show[1]) !== identity(title)) return [];
	if (show[2]) {
		if (Number(show[2]) !== season || !matchesSeries(html, title, year)) return [];
	} else if (show[3] !== year || (season !== undefined && season !== 1)) return [];
	const sections = [...html.matchAll(/<details class="episode-accordion"[^>]*>([\s\S]*?)<\/details>/g)].filter(([, section]) => {
		if (!date) return season !== undefined;
		const aired = /class="episode-airdate">\(([^<]+)\)/.exec(section)?.[1];
		const parsed = aired ? new Date(aired + ' UTC') : null;
		return parsed && Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date;
	});
	return sections.flatMap(([, section]) => {
		const episode = /id="episode-(\d+)"/.exec(section)?.[1];
		return songsIn(section).map(song => ({ episode: Number(episode), ...song }));
	});
}

export async function episodeMusic(title: string, year: string, episode: number, date: string, season?: number) {
	const slug = slugFor(title);
	if (!slug || !/^\d{4}$/.test(year) || !Number.isSafeInteger(episode) || episode < 1) return null;
	if (season !== undefined && (!Number.isSafeInteger(season) || season < 1)) return null;
	if (date ? !/^\d{4}-\d\d-\d\d$/.test(date) : season === undefined) return null;
	const base = `${origin}/shows/${slug}/`;
	const lookup = (path: string) => soundtrackPage(
		`episode-music-v2|${slug}|${year}|${season ?? ''}|${episode}|${date}|${path}`, `${base}${path}#episode-${episode}`,
		html => episodeTracks(html, title, year, date, season).filter(song => song.episode === episode));
	if (season === undefined || season === 1) {
		const found = await lookup('');
		if (found.tracks.length || season === undefined) return found;
	}
	return lookup(`season-${season}/`);
}
