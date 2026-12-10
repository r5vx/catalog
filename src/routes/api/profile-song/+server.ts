import { json } from '@sveltejs/kit';
import { searchYouTube } from '$lib/server/youtube';
import type { RequestHandler } from './$types';

export type SongPick = {
	title: string;
	artist: string;
	youtubeId: string;
	length?: string;
	art?: string;
};

/** Searches YouTube directly (via Catalog's built-in youtubei search) for full Profile Theme Songs. */
export const GET: RequestHandler = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	if (q.length < 2) return json({ songs: [] });
	try {
		const results = await searchYouTube(`${q} official audio`);
		const songs: SongPick[] = results.slice(0, 8).map((v) => ({
			title: v.title,
			artist: v.channel,
			youtubeId: v.id,
			length: v.length,
			art: v.thumb
		}));
		return json({ songs });
	} catch {
		return json({ songs: [] });
	}
};
