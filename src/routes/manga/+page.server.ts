import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const params = new URLSearchParams(url.search);
	params.set('cat', 'comics');
	redirect(308, '/browse?' + params);
};
