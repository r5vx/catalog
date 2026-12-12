import { markSetupDone, updateSettings } from '$lib/server/settings';
import { verifyTmdbKey } from '$lib/server/metadata/tmdb';
import { fail, redirect } from '@sveltejs/kit';
import { wallPosters } from '$lib/server/posterWall';
import type { Actions, PageServerLoad } from './$types';

/** Anime posters behind the first start (no key is needed for those), sent after the page. */
export const load: PageServerLoad = () => ({ posters: wallPosters() });

export const actions: Actions = {
	saveKey: async ({ request }) => {
		const key = String((await request.formData()).get('tmdbApiKey') ?? '').trim();

		if (!key) return fail(400, { keyError: 'Paste your key first.' });

		const check = await verifyTmdbKey(key);
		if (!check.ok) return fail(400, { keyError: check.message });

		updateSettings({ tmdbApiKey: key });
		markSetupDone();
		redirect(303, '/');
	},

	// Anime needs no key at all, so there's a real app on the other side of
	// this button. The key can be added from Settings whenever.
	skip: async () => {
		markSetupDone();
		redirect(303, '/');
	}
};
