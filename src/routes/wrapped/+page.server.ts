import { wrappedArt, wrappedFor, wrappedYears } from '$lib/server/wrapped';
import type { WrappedArt } from '$lib/wrapped';
import type { PageServerLoad } from './$types';

/** Wrapped for whoever is watching: ?year=2026, or the latest there is. */
export const load: PageServerLoad = async ({ url }) => {
	const asked = Number(url.searchParams.get('year'));
	const now = new Date().getFullYear();
	const year = Number.isInteger(asked) && asked > 1999 && asked <= now ? asked : (wrappedYears()[0] ?? now);
	const wrapped = await wrappedFor(year);
	// (The wide pictures follow on their own: the first slide doesn't need them.)
	return { year, wrapped, art: wrapped ? wrappedArt(wrapped).catch((): WrappedArt => ({})) : Promise.resolve<WrappedArt>({}) };
};
