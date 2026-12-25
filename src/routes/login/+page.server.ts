import { pinWait, staySignedIn, tryPin } from '$lib/server/pinTries';
import { fail, redirect } from '@sveltejs/kit';
import { wallPosters } from '$lib/server/posterWall';
import { safeBack } from '$lib/back';
import type { Actions, PageServerLoad } from './$types';

/** The wall behind the lock: sent after the page, so the PIN box never waits on it. */
export const load: PageServerLoad = (event) => ({ posters: wallPosters(), wait: pinWait(event) });

export const actions: Actions = {
	default: async (event) => {
		const { request, cookies, url } = event;
		const form = await request.formData();
		const pin = String(form.get('pin') ?? '');

		if (!tryPin(pin, event)) return fail(400, { error: "That PIN isn't right." });

		staySignedIn(cookies);
		redirect(303, safeBack(url.searchParams.get('next')) ?? '/');
	}
};
