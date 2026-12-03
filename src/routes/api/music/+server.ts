import { json } from '@sveltejs/kit';
import { animeEpisodeThemes } from '$lib/server/metadata/music';
import { episodeMusic, filmMusic } from '$lib/server/metadata/episodeMusic';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const title = (url.searchParams.get('title') ?? '').trim().slice(0, 200);
	const episode = url.searchParams.get('episode');
	const year = url.searchParams.get('year') ?? '';
	if (!title || !/^\d{4}$/.test(year)) return json({ tracks: [] });
	try {
		if (episode === null) return json(await filmMusic(title, year) ?? { tracks: [] });
		const season = url.searchParams.get('season');
		const overall = Number(url.searchParams.get('overall'));
		const scene = await episodeMusic(title, year, Number(episode), url.searchParams.get('date') ?? '',
			season === null ? undefined : Number(season)).catch(error => {
			if (!Number.isSafeInteger(overall) || overall < 1) throw error;
			return null;
		});
		if (!scene?.tracks.length && Number.isSafeInteger(overall) && overall > 0 && overall <= 20_000) {
			const themes = await animeEpisodeThemes(title, overall);
			return json({ tracks: themes.map(theme => ({ title: theme.title, artist: [theme.kind, theme.artist].filter(Boolean).join(' · '), at: '' })) });
		}
		return json(scene ?? { tracks: [] });
	} catch {
		return json({ tracks: [] }, { status: 502 });
	}
};
