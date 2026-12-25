import { lastWatchedByProfile, listProfiles } from '$lib/server/db/queries';
import { currentProfile } from '$lib/server/profile';
import { safeBack } from '$lib/back';
import type { PageServerLoad } from './$types';

/** Everyone in the house, who this device watches as now, and where to go once one is picked. */
export const load: PageServerLoad = async ({ url, cookies }) => {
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
		next: safeBack(url.searchParams.get('next')) ?? '/'
	};
};
