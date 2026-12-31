/**
 * Recognising a film's free upload on YouTube's own Movies channel (no API key):
 * the search page's movie card says "Free with ads" and its length, and the video's own page
 * proves it is on YouTube Movies & TV's official channel, public and embeddable, with the
 * film's name and running time. Kept free of imports so the offline tests can load it alone.
 */

export const YOUTUBE_MOVIES_CHANNEL_ID = 'UCuVPpxrm2VAgpH3Ktln4HXg';
export const YOUTUBE_MOVIES_CHANNEL = 'YouTube Movies & TV';

export type YouTubeMovieCard = { videoId: string; title: string; byline: string; free: boolean; year: number };
export type YouTubePlayer = {
	videoId: string;
	channelId: string;
	title: string;
	seconds: number;
	status: string;
	embeddable: boolean;
	live: boolean;
	category: string;
	/** Copy-protected (Widevine/DRM): its captions can be read, but Catalog's player can't play it. */
	drm: boolean;
};
export type YouTubeMovieTarget = { names: string[]; year: number; runtimeMinutes: number };
export type YouTubeMovieMatch = {
	videoId: string;
	title: string;
	year: number;
	type: 'movie';
	channel: string;
	uploadTitle: string;
	drm: boolean;
};

/** "Scott Pilgrim vs. The World" and "scott pilgrim vs the world" alike; & is "and". */
export function normalizeMovieName(value: string): string {
	return (value ?? '')
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/['’`]/g, '')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

function textOf(value: unknown): string {
	const one = value as { simpleText?: string; runs?: { text?: string }[] } | undefined;
	return one?.simpleText ?? one?.runs?.map((run) => run?.text ?? '').join('') ?? '';
}

function walk(value: unknown, key: string, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
	if (!value || typeof value !== 'object') return out;
	if (Array.isArray(value)) {
		for (const item of value) walk(item, key, out);
		return out;
	}
	const record = value as Record<string, unknown>;
	if (record[key] && typeof record[key] === 'object') out.push(record[key] as Record<string, unknown>);
	for (const name of Object.keys(record)) walk(record[name], key, out);
	return out;
}

/** Every movie card in a YouTube search answer (paid and free alike; the card's badges say which). */
export function parseYouTubeMovieCards(data: unknown): YouTubeMovieCard[] {
	const cards: YouTubeMovieCard[] = [];
	const seen = new Set<string>();
	for (const card of walk(data, 'movieRenderer')) {
		const videoId = String(card.videoId ?? '');
		if (!/^[\w-]{11}$/.test(videoId) || seen.has(videoId)) continue;
		const title = textOf(card.title).trim();
		const byline = (textOf(card.longBylineText) || textOf(card.shortBylineText)).trim();
		const badges = Array.isArray(card.badges) ? card.badges : [];
		const labels = badges
			.map((badge) => (badge as { metadataBadgeRenderer?: { label?: string } } | null)?.metadataBadgeRenderer?.label)
			.filter((label): label is string => typeof label === 'string');
		const free = labels.some((label) => /^Free(?:\s|$)/i.test(label));
		const meta = (Array.isArray(card.topMetadataItems) ? card.topMetadataItems : []).map(textOf).join(' ');
		const years = [...meta.matchAll(/\b(?:18|19|20)\d{2}\b/g)].map((hit) => Number(hit[0]));
		const year = years[years.length - 1] ?? 0;
		if (!title || !year) continue;
		cards.push({ videoId, title, byline, free, year });
		seen.add(videoId);
	}
	return cards;
}

function jsonAfter(text: string, marker: string): string | null {
	const at = text.indexOf(marker);
	if (at < 0) return null;
	const start = text.indexOf('{', at + marker.length);
	if (start < 0) return null;
	let depth = 0;
	let quoted = false;
	let escaped = false;
	for (let i = start; i < text.length; i++) {
		const ch = text[i];
		if (quoted) {
			if (escaped) escaped = false;
			else if (ch === '\\') escaped = true;
			else if (ch === '"') quoted = false;
		} else if (ch === '"') quoted = true;
		else if (ch === '{') depth++;
		else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
	}
	return null;
}

/** What a video's own watch page says: channel, playability, length and category. */
export function parseYouTubePlayer(html: string): YouTubePlayer | null {
	if (!html) return null;
	const inScript = html.match(/<script[^>]*\bid=["']yt-initial-player-response["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
	const raw = inScript ?? jsonAfter(html, 'ytInitialPlayerResponse');
	if (!raw) return null;
	type MediaFormat = { drmFamilies?: unknown; drmParams?: unknown; drmTrackType?: unknown };
	let data: {
		videoDetails?: { videoId?: string; channelId?: string; title?: string; lengthSeconds?: string; isLiveContent?: boolean };
		playabilityStatus?: { status?: string; playableInEmbed?: boolean };
		microformat?: { playerMicroformatRenderer?: { externalChannelId?: string; category?: string } };
		streamingData?: {
			licenseInfos?: unknown;
			drmParams?: unknown;
			initialAuthorizedDrmTrackTypes?: unknown;
			adaptiveFormats?: MediaFormat[];
			formats?: MediaFormat[];
		};
	};
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	const details = data.videoDetails ?? {};
	const status = data.playabilityStatus ?? {};
	const meta = data.microformat?.playerMicroformatRenderer ?? {};
	const streaming = data.streamingData;
	const known = (value: unknown) => value !== undefined && value !== null && (!Array.isArray(value) || value.length > 0);
	const drm = Boolean(
		known(streaming?.licenseInfos) ||
		known(streaming?.drmParams) ||
		known(streaming?.initialAuthorizedDrmTrackTypes) ||
		[...(streaming?.adaptiveFormats ?? []), ...(streaming?.formats ?? [])].some((format) => known(format?.drmFamilies) || known(format?.drmParams) || known(format?.drmTrackType))
	);
	const videoId = String(details.videoId ?? '');
	if (!videoId) return null;
	return {
		videoId,
		channelId: String(details.channelId ?? meta.externalChannelId ?? ''),
		title: String(details.title ?? ''),
		seconds: Number(details.lengthSeconds ?? 0) || 0,
		status: String(status.status ?? ''),
		embeddable: status.playableInEmbed === true,
		live: details.isLiveContent === true,
		category: String(meta.category ?? ''),
		drm
	};
}

function durationMatches(runtimeMinutes: number, seconds: number): boolean {
	if (!(runtimeMinutes > 0) || !Number.isFinite(seconds) || seconds <= 0) return false;
	// TMDB rounds very short films to whole minutes.
	if (runtimeMinutes <= 1) return seconds < 90;
	return Math.abs(seconds - runtimeMinutes * 60) <= Math.max(30, runtimeMinutes * 60 * 0.06);
}

/** The film this card and player prove, or null when either is not the official free upload. */
export function matchYouTubeMovie(card: YouTubeMovieCard, player: YouTubePlayer | null, target: YouTubeMovieTarget): YouTubeMovieMatch | null {
	if (!card.free || !/^YouTube Movies(?: & TV)?$/i.test(card.byline)) return null;
	if (card.year !== target.year) return null;
	const names = new Set(target.names.map(normalizeMovieName).filter(Boolean));
	if (!names.has(normalizeMovieName(card.title))) return null;
	if (!player || player.videoId !== card.videoId || player.channelId !== YOUTUBE_MOVIES_CHANNEL_ID) return null;
	if (player.status !== 'OK' || !player.embeddable || player.live) return null;
	if (player.category && player.category !== 'Movies') return null;
	if (!player.title || !names.has(normalizeMovieName(player.title))) return null;
	if (!durationMatches(target.runtimeMinutes, player.seconds)) return null;
	return {
		videoId: card.videoId,
		title: card.title,
		year: target.year,
		type: 'movie',
		channel: YOUTUBE_MOVIES_CHANNEL,
		uploadTitle: player.title,
		drm: player.drm
	};
}
