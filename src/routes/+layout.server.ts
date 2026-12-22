import { readLook } from '$lib/look';
import { readSettings } from '$lib/server/settings';
import { listCategories, countsByCategory, sharedCatalogCount, continueWatchingList, listProfiles } from '$lib/server/db/queries';
import { currentProfile, onThisComputer } from '$lib/server/profile';
import { discordAvailable, discordPreference } from '$lib/server/discordPresence';
import { countNotes } from '$lib/server/db/notes';
import { mangaReadingCount } from '$lib/server/mangaProgress';
import { DEFAULT_ACCENT, isHexColour } from '$lib/accent';
import { backgroundFrom } from '$lib/background';
import { logoFrom } from '$lib/logo';
import { lookPicturesToShare } from '$lib/server/lookPictures';
import { readCustomTheme } from '$lib/customTheme';
import { warmBrowseCache, hasTmdbKey } from '$lib/server/metadata';
import { warmMangaTitles } from '$lib/server/mangaTitles';
import { warmTubi } from '$lib/server/sources/tubi';
import { warmNfb } from '$lib/server/sources/nfb';
import { warmArte } from '$lib/server/sources/arte';
import { showboxSignin } from '$lib/server/showboxSignin';
import { onlineConnected, keptMe, warmMe, statusOf, friendCountOf } from '$lib/server/online';
import { whatsNewCard, whatsNewSeen, WHATS_NEW_SEEN } from '$lib/server/whatsNewCard';
import { languagePrefs } from '$lib/server/audioLanguage';
import type { LayoutServerLoad } from './$types';

let browseWarmed = false;

/** On a phone, with more than one person in the house: who this device watches as. */
function whoIsWatching(local: boolean) {
	if (local) return null;
	const profiles = listProfiles();
	if (profiles.length < 2) return null;
	return profiles.find((one) => one.id === currentProfile()) ?? null;
}

/** The accent colour and the sort list are wanted app-wide, so they load once. */
export const load: LayoutServerLoad = async ({ request, getClientAddress, cookies, url }) => {
	// TV preview can select a different profile on the same device.
	void url.pathname;
	let address = '';
	try {
		address = getClientAddress();
	} catch {}
	const local = onThisComputer(request.headers, address);
	const settings = readSettings();
	const seen = cookies.get(WHATS_NEW_SEEN);
	const updateCard = whatsNewCard(seen);
	if (!seen && !updateCard) whatsNewSeen(cookies);
	const saved = settings.accentColor ?? '';

	if (!browseWarmed) {
		browseWarmed = true;
		warmBrowseCache();
		warmMangaTitles();
		warmTubi();
		warmNfb();
		warmArte();
	}

	// The sidebar's tabs and their counts, as the library's own tabs have them.
	const sideNav = settings.sideNav !== '0';
	let sideTabs = null;
	if (sideNav) {
		const countByCategory = countsByCategory();
		const watching = new Set(continueWatchingList().map((item) => `${item.title}:${item.type}`));
		sideTabs = {
			categories: listCategories(),
			countByCategory,
			total: Object.values(countByCategory).reduce((sum, n) => sum + n, 0),
			noteCount: countNotes(),
			mangaCount: mangaReadingCount(),
			// Shared catalogs and online friends together: the people on the Friends tab.
			friendCount: sharedCatalogCount() + (onlineConnected() ? (friendCountOf(currentProfile()) ?? 0) : 0),
			watchingCount: watching.size
		};
	}

	// Online: who you are there, for the My profile button (id '' until the server has said).
	const online = onlineConnected();
	if (online) warmMe(currentProfile());
	const onlineMe = online ? (keptMe(currentProfile()) ?? { id: '', name: '', avatar: 0 }) : null;

	return {
		// The profile's language (Settings → Language): the root layout translates the page with it.
		language: languagePrefs(),
		playbackProfile: currentProfile(),
		checkTailscale: settings.tailscaleWithCatalog === '1' && process.env.CATALOG_DESKTOP === '1' &&
			!cookies.get('catalog_tv_preview') && local,
		discordPresence: !cookies.get('catalog_tv_preview') && discordAvailable(request, getClientAddress) ? discordPreference() : null,
		onlineMe,
		// The status beside My profile (online, away, dnd, invisible).
		onlineStatus: online ? statusOf(currentProfile()) : 'online',
		sideTabs,
		// No TMDB key: a banner says so (src/lib/TmdbBanner.svelte), as most pages need one.
		tmdbMissing: !hasTmdbKey(),
		accent: isHexColour(saved) ? saved : DEFAULT_ACCENT,
		hiddenSorts: (settings.hiddenSorts ?? '').split(',').filter(Boolean),
		sectionOrder: (settings.sectionOrder ?? '').split(',').filter(Boolean),
		hiddenSections: (settings.hiddenSections ?? '').split(',').filter(Boolean),
		hiddenTabs: (settings.hiddenTabs ?? '').split(',').filter(Boolean),
		hiddenTiles: (settings.hiddenTiles ?? '').split(',').filter(Boolean),
		hiddenHome: (settings.hiddenHome ?? '').split(',').filter(Boolean),
		homeHero: settings.homeHero ?? 'all',
		homeHeroSize: settings.homeHeroSize ?? 'large',
		homeLogos: settings.homeLogos !== '0' && settings.homeLogos !== 'false',
		titleBackdropSize: settings.titleBackdropSize ?? 'medium',
		look: readLook(settings.look),
		tabOrder: (settings.tabOrder ?? '').split(',').filter(Boolean),
		theme: settings.theme ?? '',
		customTheme: settings.theme === 'custom' ? readCustomTheme(settings.customTheme) : null,
		// Wide with the sidebar unless turned off (Settings → Personalization → Layout).
		wideLayout: settings.wideLayout !== '0',
		// Themed Windows title bar: on by default (only '0' turns it off). A valid #rrggbb colour replaces the theme's.
		titleBar: settings.titleBar !== '0',
		titleBarColor: /^#[0-9a-f]{6}$/i.test(settings.titleBarColor ?? '') ? (settings.titleBarColor as string).toLowerCase() : '',
		// Rating stars: 5, or 10 for halves like 8.5 (Settings → Personalization → Ratings).
		ratingStars: settings.ratingStars === '10' ? 10 : 5,
		sideNav,
		// Catasong in the sidebar, once pinned from the game itself.
		// The Code's alternate wording is English-only. When a translated app language is on,
		// normal translated wording wins over the English alternates ("Papa's back", etc.).
		altMode: settings.altMode === '1' && languagePrefs().app === 'en',
		background: backgroundFrom(settings),
		// Your own logo, or Catalog's (Settings → Personalization → Logo).
		logo: logoFrom(settings),
		// A background or picture logo friends' "Try their look" doesn't have yet: the page sends a smaller copy (src/lib/lookPictures.ts).
		lookShare: online ? lookPicturesToShare(settings) : [],
		showboxSignin: showboxSignin(),
		whoIsWatching: whoIsWatching(local),
		// After an update: a few lines once per device (WhatsNewCard.svelte).
		whatsNew: updateCard
	};
};
