import { askAs } from '$lib/server/askAs';
import type { RequestHandler } from './$types';
import { subtitlesToTry, toVtt, type SubtitleOption } from '$lib/server/rokuCaptions';

/**
 * Subtitles for what the Roku plays, as WebVTT (a format the Roku reads itself): ?title=&type=&season=&episode=&year=&share=.
 * Only for Roku apps older than /api/roku/captions; they ask when subtitles are on.
 */
export const GET: RequestHandler = async ({ url, request }) => {
	const { ask } = askAs({ request, url });

	const params = new URLSearchParams();
	for (const name of ['title', 'type', 'season', 'episode', 'year', 'share', 'tmdb']) {
		const value = url.searchParams.get(name);
		if (value && value !== '0') params.set(name, value);
	}
	const list = ((await ask<SubtitleOption[]>(`/api/watch/subtitles?${params}`)) ?? []).filter((s) => !s.check);
	for (const sub of subtitlesToTry(list)) {
		const content = new URLSearchParams({ url: sub.url, show: params.get('title') ?? '' });
		if (params.get('season')) content.set('season', params.get('season')!);
		if (params.get('episode')) content.set('episode', params.get('episode')!);
		const text = (await ask<{ content: string }>(`/api/watch/subtitle-content?${content}`))?.content;
		const vtt = text ? toVtt(text) : '';
		if (vtt) return new Response(vtt, { headers: { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' } });
	}
	return new Response('WEBVTT\n\n', { status: 404, headers: { 'Content-Type': 'text/vtt; charset=utf-8' } });
};
