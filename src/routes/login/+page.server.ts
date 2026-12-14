import { sessionToken } from '$lib/server/settings';
import { pinWait, tryPin } from '$lib/server/pinTries';
import { fail, redirect } from '@sveltejs/kit';
import { wallPosters } from '$lib/server/posterWall';
import type { Actions, PageServerLoad } from './$types';

/** The wall behind the lock: sent after the page, so the PIN box never waits on it. */
export const load: PageServerLoad = (event) => ({ posters: wallPosters(), wait: pinWait(event) });

export const actions: Actions = {
	default: async (event) => {
		const { request, cookies, url } = event;
		const form = await request.formData();
		const pin = String(form.get('pin') ?? '');

		if (!tryPin(pin, event)) return fail(400, { error: 'That PIN is not right.' });

		cookies.set('catalog_auth', sessionToken(), {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			// Catalog runs over plain http on your own network, so a "Secure"
			// cookie would be thrown away by the browser the moment it arrived —
			// which looks exactly like the PIN being wrong, over and over.
			secure: false,
			// A year: this is your own device, you should not have to keep doing this.
			maxAge: 60 * 60 * 24 * 365
		});

		const next = url.searchParams.get('next');
		redirect(303, next && next.startsWith('/') ? next : '/');
	}
};
