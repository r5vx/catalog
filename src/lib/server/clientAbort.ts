/**
 * A request the client dropped before its answer was ready: a phone closing the player, a page
 * going away, a TV losing Wi-Fi. Node rejects the unfinished body read with `Error: aborted`
 * (from abortIncoming), or the stream with ECONNRESET; SvelteKit passes that to handleError.
 * That's not a fault in Catalog (a report says only "Server error" for a screen already gone), so
 * it's kept out of the error log and problem reports.
 */
const CLOSED_CODES = new Set(['ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE', 'UND_ERR_CLOSED', 'ABORT_ERR']);

export function clientGone(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	if (!error || typeof error !== 'object') return false;
	const err = error as { name?: unknown; message?: unknown; code?: unknown; stack?: unknown };
	if (err.name === 'AbortError') return true;
	if (typeof err.message === 'string' && /^aborted$/i.test(err.message.trim())) return true;
	if (typeof err.code === 'string' && CLOSED_CODES.has(err.code)) return true;
	return typeof err.stack === 'string' && /abortIncoming|socket hang up/i.test(err.stack);
}
