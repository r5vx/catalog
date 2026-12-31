import { json } from '@sveltejs/kit';
import { asrState, prepareAsr, transcribeAsr } from '$lib/server/asr';
import type { RequestHandler } from './$types';

/** At most 8 s of 16 kHz mono sound: a live stretch is about 5 s, not minutes. */
const MAX_LIVE_BYTES = 8 * 16000 * 4;

/**
 * Auto-generated subtitles for what's playing (live channels and copies whose stream is one
 * file, in WatchPlayer): one short stretch (about 5 s) of 16 kHz mono Float32 sound comes in,
 * the native recognizer hears it and its tokens go back to the player to show. The player taps
 * the playing video's own audio, so this works for any live channel and any saved broadcast,
 * from a phone or TV joined to this computer as well as Catalog on the computer itself.
 */
export const POST: RequestHandler = async ({ request }) => {
	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > MAX_LIVE_BYTES) return new Response(null, { status: 413 });
	const body = await request.arrayBuffer().catch(() => null);
	if (!body || body.byteLength < 4 || body.byteLength % 4 !== 0 || body.byteLength > MAX_LIVE_BYTES) return new Response(null, { status: 400 });
	const samples = new Float32Array(body);
	try {
		const heard = await transcribeAsr(samples, 16000, 'live');
		return json({ ...heard, state: asrState() });
	} catch (failure) {
		return json({ error: String((failure as Error)?.message || failure), state: asrState() }, { status: 503 });
	}
};

export const GET: RequestHandler = async () => {
	prepareAsr();
	return json(asrState());
};
