import { json, error } from '@sveltejs/kit';
import { updateSettings } from '$lib/server/settings';
import { isHomeHeroMode, isHomeHeroSize, TITLE_BACKDROP_SIZES } from '$lib/homeSections';
import type { RequestHandler } from './$types';

const isKeyList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.length <= 100 && value.every((key) => typeof key === 'string' && /^[a-z0-9-]{1,40}$/.test(key));
const isTitleBackdropSize = (value: unknown): value is string =>
	typeof value === 'string' && TITLE_BACKDROP_SIZES.some((s) => s.key === value);

/**
 * Saves the library tabs' layout. Body: { hidden?: ["notes", …], order?: ["all", "anime", …], homeHero?: "anime", homeHeroSize?: "large" }.
 * Either can be sent alone.
 */
export const POST: RequestHandler = async ({ request }) => {
	const { hidden, order, sectionLinks, tiles, home, homeHero, homeHeroSize, homeLogos, titleBackdropSize } = await request.json();
	if (hidden !== undefined && !isKeyList(hidden)) return error(400, 'Bad list of tabs');
	if (order !== undefined && !isKeyList(order)) return error(400, 'Bad tab order');
	if (homeHero !== undefined && !isHomeHeroMode(homeHero)) return error(400, 'Bad home slideshow mode');
	if (homeHeroSize !== undefined && !isHomeHeroSize(homeHeroSize)) return error(400, 'Bad home slideshow size');
	if (homeLogos !== undefined && typeof homeLogos !== 'boolean') return error(400, 'Bad home logos setting');
	if (titleBackdropSize !== undefined && !isTitleBackdropSize(titleBackdropSize)) return error(400, 'Bad title backdrop size');
	// (`tiles`: the library's stat cards, hidden on their own.)
	// (`home`: Home's sections.)
	if (hidden !== undefined) updateSettings({ [home === true ? 'hiddenHome' : tiles === true ? 'hiddenTiles' : sectionLinks === true ? 'hiddenSections' : 'hiddenTabs']: [...new Set(hidden)].join(',') });
	if (order !== undefined) updateSettings({ [sectionLinks === true ? 'sectionOrder' : 'tabOrder']: [...new Set(order)].join(',') });
	if (homeHero !== undefined) updateSettings({ homeHero });
	if (homeHeroSize !== undefined) updateSettings({ homeHeroSize });
	if (homeLogos !== undefined) updateSettings({ homeLogos: homeLogos ? '1' : '0' });
	if (titleBackdropSize !== undefined) updateSettings({ titleBackdropSize });
	return json({ ok: true });
};
