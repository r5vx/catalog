import { redirect } from '@sveltejs/kit';
import { readSettings } from '$lib/server/settings';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	if (readSettings().hideManga === '1') redirect(308, '/browse');
	const params = new URLSearchParams(url.search);
	params.set('cat', 'comics');
	redirect(308, '/browse?' + params);
};
