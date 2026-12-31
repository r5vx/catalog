import { json } from '@sveltejs/kit';
import { reportProblem, sendExplicitReport } from '$lib/server/online';
import { reportScreen } from '$lib/server/reportScreen';
import type { RequestHandler } from './$types';

/**
 * A problem a screen noticed, sent to the owner if reports are on: subtitles that wouldn't match,
 * a video that wouldn't play, an error on a page (src/lib/problemReport.ts), or feedback written by
 * someone in the player. Body: { kind, title, details, explicit? }. Which screen it came from and
 * who was watching are added here.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const kind = body?.kind === 'subtitles' || body?.kind === 'error' || body?.kind === 'feedback' ? body.kind : 'other';
	const details = body?.details && typeof body.details === 'object' ? body.details : {};
	const title = typeof body?.title === 'string' ? body.title.slice(0, 160) : '';
	if (!title) return json({ ok: false, error: 'Missing report title.' }, { status: 400 });
	if (body?.explicit === true) {
		const res = await sendExplicitReport(kind, title, { ...reportScreen(request), ...details });
		return json(res, { status: res.ok ? 200 : 502 });
	}
	reportProblem(kind, title, { ...reportScreen(request), ...details });
	return json({ ok: true });
};
