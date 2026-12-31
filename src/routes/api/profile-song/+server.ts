import { json } from '@sveltejs/kit';
import { searchYouTube } from '$lib/server/youtube';
import { noteSongSearch } from '$lib/server/profileSongs';
import { currentProfile } from '$lib/server/profile';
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
	const results = await searchYouTube(`${q} official audio`).catch(() => null);
	if (!results) return json({ songs: [] }, { status: 502 });
	const songs: SongPick[] = results.slice(0, 8).map((v) => ({
		title: v.title,
		artist: v.channel,
		youtubeId: v.id,
		length: v.length,
		art: v.thumb
	}));
	noteSongSearch(currentProfile(), songs.map((song) => song.youtubeId));
	return json({ songs });
};
