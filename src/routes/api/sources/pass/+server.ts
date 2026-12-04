import { error, json } from '@sveltejs/kit';
import { catalogDesktop } from '$lib/youtubeDevice';
import { CHECK_PAGES, passCheck } from '$lib/server/siteRefusals';
import { forgetAvailability } from '$lib/server/availability';

/**
 * { source, title?, type?, year? }: opens that source's site in a window on this computer for the
 * person here to pass its security check by hand (siteRefusals.ts), then forgets what was known
 * about the title's sources so its page asks again. Only from the desktop app's own window: the
 * window opens on the computer, where nobody may be when a phone or TV asks.
 */
export async function POST({ request }) {
	if (!catalogDesktop(request.headers.get('user-agent') ?? '')) error(403, 'Only on the computer.');
	const body = (await request.json().catch(() => ({}))) as { source?: unknown; title?: unknown; type?: unknown; year?: unknown };
	if (typeof body.source !== 'string' || !CHECK_PAGES[body.source]) error(400, 'Unknown source.');
	const result = await passCheck(body.source);
	if (result?.passed && typeof body.title === 'string') forgetAvailability(body.title, String(body.type ?? ''), String(body.year ?? ''));
	return json({ passed: Boolean(result?.passed) });
}
