import { json } from '@sveltejs/kit';
import {
	askAutoCaptions,
	autoCaptionState,
	currentAutoCaptionJob,
	finishAutoCaption,
	nextAutoCaptionJob,
	noteAutoCaptionProgress
} from '$lib/server/autoCaptions';
import { asrState, prepareAsr } from '$lib/server/asr';
import { allowedCaptionUrl } from '$lib/server/captionUrls';
import { onThisComputer } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * Captions made from a copy's own sound track (src/lib/server/autoCaptions.ts).
 *   POST { copy, master, language, audioLanguage?, audio, rendition?, show, title, duration }
 *                                → { state: 'known' | 'asked' | 'none', progress?, option? }
 *   GET ?copy=&language=&audio=  → { state, progress?, option?, error? }  what to show the viewer
 *   GET ?work=1                  → { job }    for the hidden /caption-maker page
 *   GET ?key=&generation=        → { current }
 *   GET ?model=1                 → { model, progress, downloadedMB, totalMB, worker, error? } (starts the download/load)
 *   PUT { key, generation, progress? } or { key, generation, content?, error? }
 */
export const GET: RequestHandler = async ({ url, request, getClientAddress }) => {
	const local = onThisComputer({ request, getClientAddress });
	if (url.searchParams.has('model')) {
		// Any screen of this Catalog (desktop, phone, TV) may ready the model; the hidden
		// caption-maker page's own work and chunk routes stay local-computer only below.
		prepareAsr();
		return json(asrState());
	}
	if (url.searchParams.has('work')) {
		if (!local) return json({ job: null }, { status: 403 });
		return json({ job: nextAutoCaptionJob() });
	}
	if (url.searchParams.has('generation')) {
		if (!local) return json({ current: false }, { status: 403 });
		return json({ current: currentAutoCaptionJob(url.searchParams.get('key') ?? '', url.searchParams.get('generation') ?? '') });
	}
	const copy = url.searchParams.get('copy') ?? '';
	if (!copy) return json({ state: 'idle' });
	return json(autoCaptionState(copy, url.searchParams.get('language') ?? 'en', url.searchParams.get('audio') ?? 'default'));
};

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	// The hidden caption-maker runs on this computer; phones and TVs joined to it may ask it to
	// make captions too. Their stream addresses are limited to app paths or public http(s) hosts
	// (never the house's own network), while Catalog on this computer may use any of its sources.
	const local = onThisComputer({ request, getClientAddress });
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body) return json({ state: 'none' });
	const serverHost = request.headers.get('host') ?? '';
	const master = allowedCaptionUrl(body.master, local, serverHost);
	if (!master) return json({ state: 'none' }, { status: 400 });
	const copy = typeof body.copy === 'string' ? body.copy : '';
	const language = typeof body.language === 'string' ? body.language : 'en';
	const audioLanguage = typeof body.audioLanguage === 'string' ? body.audioLanguage : language;
	const audio = typeof body.audio === 'string' ? body.audio : 'default';
	const dashAudio = typeof body.rendition === 'string' && /^dash:\d{1,3}$/.test(body.rendition) ? body.rendition : undefined;
	const rendition = dashAudio ?? allowedCaptionUrl(body.rendition, local, serverHost);
	const answer = askAutoCaptions({
		copy,
		master,
		language,
		audioLanguage,
		audio,
		rendition,
		show: typeof body.show === 'string' ? body.show.slice(0, 200) : '',
		title: typeof body.title === 'string' ? body.title.slice(0, 200) : '',
		duration: Number(body.duration) || 0
	});
	return json(answer);
};

export const PUT: RequestHandler = async ({ request, getClientAddress }) => {
	if (!onThisComputer({ request, getClientAddress })) return json({ ok: false }, { status: 403 });
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body?.key) return json({ ok: false });
	const key = String(body.key);
	const generation = String(body.generation ?? '');
	if (!currentAutoCaptionJob(key, generation)) return json({ ok: false });
	if (typeof body.content === 'string' || body.done === true || body.error) {
		const ok = finishAutoCaption(key, generation, typeof body.content === 'string' ? body.content : null, body.error ? String(body.error) : undefined);
		return json({ ok: true, kept: ok });
	}
	noteAutoCaptionProgress(key, generation, Number(body.progress) || 0);
	return json({ ok: true });
};
