import { listCategories, insertEntry } from '$lib/server/db/queries';
import { parseEntryForm } from '$lib/server/form';
import { today } from '$lib/server/entries';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import { contentVisibility, visibleCategories } from '$lib/server/contentVisibility';
import { fail, redirect } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';

/** Someone else's own list only holds titles that have a page of their own. */
const ownersOnly = () => {
	if (currentProfile() !== MAIN_PROFILE) redirect(303, '/entry/new');
};

export const load: PageServerLoad = async () => {
	ownersOnly();
	return {
		categories: visibleCategories(listCategories(), contentVisibility().hideAnime),
		// You usually add something the day you watch it, so today is pre-filled.
		// Clear the box if that is not true.
		defaults: { finishedOn: today() }
	};
};

export const actions: Actions = {
	default: async ({ request }) => {
		ownersOnly();
		const form = await request.formData();
		const { error, values } = parseEntryForm(form);

		if (error) return fail(400, { error });

		const id = insertEntry(values);
		redirect(303, `/entry/${id}`);
	}
};
