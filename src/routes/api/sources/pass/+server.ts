import { error, json } from '@sveltejs/kit';
import { selectedTmdbId } from '$lib/watchType';
import { catalogDesktop } from '$lib/youtubeDevice';
import { onThisComputer } from '$lib/server/profile';
import type { RequestHandler } from './$types';
import { answeredAgain, CHECK_PAGES, passCheck } from '$lib/server/siteRefusals';
import { electronSitePass } from '$lib/server/electron-fetch';
import { rivePage } from '$lib/server/sources/rive';
import { forgetAvailability } from '$lib/server/availability';

/**
 * { source, title?, type?, year? }: opens that source's site in a window on this computer for the
 * person here to pass its security check by hand (siteRefusals.ts), then forgets what was known
 * about the title's sources so its page asks again. Only from the desktop app's own window: the
 * window opens on the computer, where nobody may be when a phone or TV asks.
 */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	if (!onThisComputer(request.headers, getClientAddress()) || !catalogDesktop(request.headers.get('user-agent') ?? '')) {
		error(403, 'Only on the computer.');
	}
	const body: unknown = await request.json().catch(() => null);
	if (!body || typeof body !== 'object' || !('source' in body) || typeof body.source !== 'string') error(400, 'Unknown source.');
	const { type: kind, tmdb, season, episode, title, year } = body as Record<string, unknown>;
	const type = kind === 'tv' ? 'tv' : 'movie';
	const id = selectedTmdbId(type, tmdb);
	let result;
	if (body.source === 'Rive') {
		// This window is always interactive. Only accept a title ID, never a caller-supplied URL.
		const slot = (value: unknown, min: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min ? value : 1;
		const page = id
			? rivePage({ type, id, season: type === 'tv' ? slot(season, 0) : 0, episode: type === 'tv' ? slot(episode, 1) : 0 })
			: 'https://rivestream.st/';
		result = await electronSitePass('Rive', page);
		if (result?.reason) return json({ passed: false, reason: result.reason });
		if (result?.passed) answeredAgain('Rive');
	} else {
		if (!Object.hasOwn(CHECK_PAGES, body.source)) error(400, 'Unknown source.');
		result = await passCheck(body.source);
	}
	if (result?.passed && typeof title === 'string') forgetAvailability(title, type, typeof year === 'string' ? year : '', id);
	return json({ passed: Boolean(result?.passed) });
};
