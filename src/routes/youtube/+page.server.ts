import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { onThisComputer } from '$lib/server/profile';
import { readSettings } from '$lib/server/settings';
import { youtubePhoneLink } from '$lib/server/youtubePhone';
import { cachedYouTubeWall } from '$lib/server/youtubeWall';

/**
 * Whether YouTube can open here (the desktop app, on its own computer), and which way. A phone gets
 * YouTube's mobile website through the computer instead (src/lib/server/youtubePhone.ts).
 */
export const load: PageServerLoad = async ({ request, getClientAddress, url }) => {
	const desktop = typeof process.send === 'function' && !!process.env.CATALOG_DESKTOP;
	const canOpen = desktop && onThisComputer({ request, getClientAddress });
	const agent = request.headers.get('user-agent') ?? '';
	// Catalog's own iPhone app opens YouTube itself (ios/Catalog/MainViewController.swift), straight
	// from YouTube with its no-ads script, so its page is only a way in (or a bookmark back to it).
	const app = /CatalogPhone\//.test(agent);
	// In Safari on an iPhone: through the computer, YouTube stops a video about a minute in with
	// "Something went wrong", so the page says it isn't available there instead of opening it.
	const iphone = !app && !canOpen && /iPhone|iPod|iPad/i.test(agent);
	const phone = !app && !iphone && /Android|Mobile/i.test(agent);
	// A phone goes straight to YouTube (this page's moving wall was a stop on the way, 2026-11-09).
	const phoneLink = !canOpen && phone ? youtubePhoneLink(request, url) : null;
	if (phoneLink) redirect(303, phoneLink);
	return {
		thumbs: cachedYouTubeWall(),
		canOpen,
		inside: readSettings().youtubeInside === '1',
		phoneLink,
		iphone,
		app
	};
};
