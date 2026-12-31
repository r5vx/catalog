import { json } from '@sveltejs/kit';
import { currentAutoCaptionJob } from '$lib/server/autoCaptions';
import { asrState, prepareAsr, transcribeAsr } from '$lib/server/asr';
import { onThisComputer } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * One 30 s stretch of a copy's sound, for the native speech recognizer used by the hidden
 * /caption-maker page (src/lib/server/asr.ts). Body: Float32Array samples at 16 kHz, mono, as
 * application/octet-stream. Answers the recognizer's BPE tokens with start times and durations.
 * 503 means the native engine isn't available: the page then hears the stretch with Whisper.
 */
export const POST: RequestHandler = async ({ url, request, getClientAddress }) => {
	if (!onThisComputer({ request, getClientAddress })) return json({ error: 'local-only' }, { status: 403 });
	const key = url.searchParams.get('key') ?? '';
	const generation = url.searchParams.get('generation') ?? '';
	if (!currentAutoCaptionJob(key, generation)) return json({ error: 'gone' }, { status: 409 });
	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > 4 * 1024 * 1024) return new Response(null, { status: 413 });
	const body = await request.arrayBuffer().catch(() => null);
	if (!body || body.byteLength < 4 || body.byteLength % 4 !== 0 || body.byteLength > 4 * 1024 * 1024) return new Response(null, { status: 400 });
	const samples = new Float32Array(body);
	try {
		const heard = await transcribeAsr(samples);
		return json(heard);
	} catch (failure) {
		const state = asrState();
		return json({ error: String((failure as Error)?.message || failure), state }, { status: 503 });
	}
};

/** The page can ask how the engine is doing (same answer as ?model=1 on the parent route). */
export const GET: RequestHandler = async ({ request, getClientAddress }) => {
	if (!onThisComputer({ request, getClientAddress })) return json({ error: 'local-only' }, { status: 403 });
	prepareAsr();
	return json(asrState());
};
