import { lastWatchedByProfile, listProfiles } from '$lib/server/db/queries';
import { currentProfile } from '$lib/server/profile';
import type { PageServerLoad } from './$types';

/** Everyone in the house, who this device watches as now, and where to go once one is picked. */
export const load: PageServerLoad = async ({ url, cookies }) => {
	const next = url.searchParams.get('next') ?? '/';
	const last = lastWatchedByProfile();
	return {
		profiles: listProfiles().map((person) => {
			const seen = last[person.id];
			return {
				...person,
				watching: seen ? (seen.season || seen.episode ? `${seen.title} · S${seen.season}E${seen.episode}` : seen.title) : ''
			};
		}),
		// Nobody highlighted the first time.
		current: cookies.get('catalog_profile') !== undefined ? currentProfile() : null,
		// Only a page of this Catalog (never another site).
		next: next.startsWith('/') && !next.startsWith('//') ? next : '/'
	};
};
