import { json, error } from '@sveltejs/kit';
import { readSettings, updateSettings } from '$lib/server/settings';
import { isHomeHeroMode, isHomeHeroSize, TITLE_BACKDROP_SIZES } from '$lib/homeSections';
import { isBrowseSection } from '$lib/browseSections';
import type { RequestHandler } from './$types';

const isKeyList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.length <= 100 && value.every((key) => typeof key === 'string' && /^[a-z0-9-]{1,40}$/.test(key));
const FRIENDS_FEED_SIZES = ['small', 'medium', 'large'];
const isPeopleList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.length <= 200 && value.every((id) => typeof id === 'string' && /^[A-Z0-9]{16}$/.test(id));
const isTitleBackdropSize = (value: unknown): value is string =>
	typeof value === 'string' && TITLE_BACKDROP_SIZES.some((s) => s.key === value);
const isBrowseList = (value: unknown): value is string[] =>
	isKeyList(value) && value.every((key) => isBrowseSection(key));

/**
 * Saves the library tabs' layout. Body: { hidden?: ["notes", …], order?: ["all", "anime", …], homeHero?: "anime", homeHeroSize?: "large" }.
 * Either can be sent alone.
 */
export const POST: RequestHandler = async ({ request }) => {
	const { hidden, order, hiddenBrowse, hideManga, hideAnime, sectionLinks, tiles, home, homeHero, homeHeroSize, homeLogos, titleBackdropSize, friendsFeedSize, friendsFeedPeople } = await request.json();
	if (hidden !== undefined && !isKeyList(hidden)) return error(400, 'Bad list of tabs');
	if (order !== undefined && !isKeyList(order)) return error(400, 'Bad tab order');
	if (hiddenBrowse !== undefined && !isBrowseList(hiddenBrowse)) return error(400, 'Bad request');
	if (hideManga !== undefined && typeof hideManga !== 'boolean') return error(400, 'Bad request');
	if (hideAnime !== undefined && typeof hideAnime !== 'boolean') return error(400, 'Bad request');
	if (homeHero !== undefined && !isHomeHeroMode(homeHero)) return error(400, 'Bad home slideshow mode');
	if (homeHeroSize !== undefined && !isHomeHeroSize(homeHeroSize)) return error(400, 'Bad home slideshow size');
	if (homeLogos !== undefined && typeof homeLogos !== 'boolean') return error(400, 'Bad home logos setting');
	if (titleBackdropSize !== undefined && !isTitleBackdropSize(titleBackdropSize)) return error(400, 'Bad title backdrop size');
	if (friendsFeedSize !== undefined && !FRIENDS_FEED_SIZES.includes(friendsFeedSize)) return error(400, 'Bad poster size');
	if (friendsFeedPeople !== undefined && !isPeopleList(friendsFeedPeople)) return error(400, 'Bad list of friends');
	// (`tiles`: the library's stat cards, hidden on their own.)
	// (`home`: Home's sections.)
	if (hidden !== undefined) updateSettings({ [home === true ? 'hiddenHome' : tiles === true ? 'hiddenTiles' : sectionLinks === true ? 'hiddenSections' : 'hiddenTabs']: [...new Set(hidden)].join(',') });
	if (order !== undefined) updateSettings({ [sectionLinks === true ? 'sectionOrder' : 'tabOrder']: [...new Set(order)].join(',') });
	if (hiddenBrowse !== undefined) updateSettings({ hiddenBrowse: [...new Set(hiddenBrowse)].join(',') });
	if (hideManga !== undefined) updateSettings({ hideManga: hideManga ? '1' : undefined });
	if (hideAnime !== undefined) updateSettings({ hideAnime: hideAnime ? '1' : undefined });
	if (homeHero !== undefined) updateSettings({ homeHero });
	if (homeHeroSize !== undefined) updateSettings({ homeHeroSize });
	if (homeLogos !== undefined) updateSettings({ homeLogos: homeLogos ? '1' : '0' });
	if (titleBackdropSize !== undefined) updateSettings({ titleBackdropSize });
	// (Friends' "watched lately": its posters' size, and whose it shows.)
	if (friendsFeedSize !== undefined) updateSettings({ friendsFeedSize });
	if (friendsFeedPeople !== undefined) updateSettings({ friendsFeedPeople: [...new Set(friendsFeedPeople)].join(',') });
	// The saved slideshow mode can't stay on a kind that's now hidden: everything else is its fallback.
	const now = readSettings();
	if ((now.hideAnime === '1' && now.homeHero === 'anime') || (now.hideManga === '1' && now.homeHero === 'comics')) {
		updateSettings({ homeHero: 'all' });
	}
	return json({ ok: true });
};
