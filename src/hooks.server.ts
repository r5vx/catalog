import { languagePrefs } from '$lib/server/audioLanguage';
import { languageByCode } from '$lib/i18n/languages';
import { error, redirect, type Handle, type HandleServerError, type RequestEvent } from '@sveltejs/kit';
import { scheduleSongsAhead } from '$lib/server/profileSongs';
import { pinIsSet, sessionToken, setupNeeded, readSettings, updateSettings } from '$lib/server/settings';
// Imported for its side effect: it starts listening for update progress from
// the desktop app at boot, not the first time someone opens Settings.
import '$lib/server/updater';
import { consumePdfToken } from '$lib/server/pdf';
import { scheduleBackfill } from '$lib/server/backfill';
import { recategorizeAnime } from '$lib/server/recategorize';
import { watchOutsideRequests } from '$lib/server/slowRequests';
import { forgetFinishedSubtitles, listProfiles, profileExists } from '$lib/server/db/queries';
import { withProfile, MAIN_PROFILE, NO_PROFILE, onThisComputer } from '$lib/server/profile';
import { keepShowboxSigninFresh } from '$lib/server/showboxSignin';
import { clearOldStrips } from '$lib/server/previewStrips';
import { dropOldLookups, keepWithinLimit, tellAppItsShare, tidyVideos } from '$lib/server/storage';
import { moveOffAniList } from '$lib/server/offAniList';
import { scheduleNewEpisodeChecks } from '$lib/server/newEpisodes';
import { startOnline, noteInUse, whileInUse, noteHere, reportProblem, reportAnswer } from '$lib/server/online';
import { reportDevice, reportScreen } from '$lib/server/reportScreen';
import { reportContext, reportMedia } from '$lib/server/reportContext';
import { scheduleNextAirs } from '$lib/server/nextAirs';
import { installSecureDns } from '$lib/server/secureDns';
import { noteOwnAddress } from '$lib/server/ownFetch';
import { resumeDownloads } from '$lib/server/downloads';
import { liveGuide } from '$lib/server/liveGames';
import { plutoLiveGuide } from '$lib/server/sources/pluto';
import { warmShowboxSession } from '$lib/server/siteRefusals';
import { checkNewReplays, warmChannelReplays } from '$lib/server/replayAnswer';
import { linkUnmatchedSoon } from '$lib/server/linkEntry';
import { customThemeCss, readCustomTheme } from '$lib/customTheme';
import { lookCss, lookFontFaces, lookFontsUrl, readLook } from '$lib/look';
import { startYouTubeForPhones } from '$lib/server/youtubePhone';
import { noteFireTv } from '$lib/server/fireTvInstall';
import { tellDesktopIcon } from '$lib/server/appIcon';
import { tailscaleWithCatalog } from '$lib/server/tailscale';
import { checkNyaaWishes } from '$lib/server/sources/nyaa';
import { db } from '$lib/server/db';
import { closeInventory, resumeInventory, noteUserActivity } from '$lib/server/inventory';
import { scheduleNewReplays } from '$lib/server/sources/newReplays';
import { reportMainErrors } from '$lib/server/mainErrors';
import { keepGoingOnErrors } from '$lib/server/serverErrors';
import { clientGone } from '$lib/server/clientAbort';
import { building, dev } from '$app/environment';

/** Ends the server with its databases closed: their journals folded in, the files let go. */
function closeAndExit() {
	try {
		db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	} catch {}
	try {
		db.close();
	} catch {}
	try {
		closeInventory();
	} catch {}
	process.exit(0);
}

// Catalog is closing (electron/main.cjs). A moment for what its pages sent as they closed (the place in the video, the
// last words of a note), then no new requests, and two seconds for the ones being answered (SHUTDOWN_TIMEOUT there).
if (process.env.CATALOG_DESKTOP === '1' && process.send) {
	let closing = false;
	process.on('message', (message) => {
		if (closing || (message as { type?: string } | null)?.type !== 'desktop-shutdown') return;
		closing = true;
		process.once('sveltekit:shutdown', closeAndExit);
		setTimeout(() => process.emit('SIGTERM', 'SIGTERM'), 250);
		// (Asked before it was listening, it never hears that it stopped.)
		setTimeout(closeAndExit, 3500);
	});
}

// One background lookup failing where nothing catches it is written down, and doesn't end the server.
if (!dev && !building) keepGoingOnErrors();

// Before anything asks another site for something: a time limit for every outside request,
// and a note of the slow ones (on /api/diagnostics).
watchOutsideRequests();

// Names looked up over HTTPS (Cloudflare, Google), so a provider's DNS blocks don't hide the sources.
installSecureDns();

// The inventory's own server (src/lib/server/inventory.ts) only answers its questions: none of
// Catalog's background work, which is for a real library.
if (process.env.CATALOG_INVENTORY !== '1') {
	// Runtimes, synopses and outside scores that the search results never carried
	// get filled in shortly after the app opens, without anyone asking.
	scheduleBackfill();
	recategorizeAnime();
	// Titles added with only a name (no TMDB number) are matched, so they get their year and details.
	linkUnmatchedSoon();

	// Preview pictures not opened for 60 days go.
	clearOldStrips();

	// Anime added from AniList moves to TMDB's copy, a minute in (src/lib/server/offAniList.ts).
	setTimeout(() => {
		moveOffAniList()
			.then((report) => report.moved.length && console.log(`[off-anilist] moved ${report.moved.length}, left ${report.left.length}`))
			.catch((error) => console.error('[off-anilist]', error));
	}, 60_000).unref?.();

	// The app icon chosen in Settings → Personalization, for the desktop app's windows and shortcuts.
	tellDesktopIcon();

	// Tailscale on with Catalog, when that's chosen in Settings → TV and phones.
	if (!building) setTimeout(() => void tailscaleWithCatalog().catch(() => {}), 2_000).unref?.();

	// What's kept to load faster stays within the limit in Settings → Library: now, and every hour.
	tellAppItsShare();
	keepWithinLimit();
	setInterval(keepWithinLimit, 60 * 60 * 1000).unref?.();
	void tidyVideos();
	setInterval(tidyVideos, 30 * 60 * 1000).unref?.();
	// Answers nothing reads any more go too: five minutes in, then once a day.
	setTimeout(() => void dropOldLookups(), 5 * 60 * 1000).unref?.();
	setInterval(() => void dropOldLookups(), 24 * 60 * 60 * 1000).unref?.();

	// Subtitles kept for shows that are done with go now, and every hour after.
	forgetFinishedSubtitles();
	// SubDL is no longer asked (it needed a key and added little): its key isn't kept.
	if (readSettings().subdlApiKey || readSettings().subdlSeen) updateSettings({ subdlApiKey: undefined, subdlSeen: undefined });
	setInterval(forgetFinishedSubtitles, 60 * 60 * 1000).unref?.();

	// Shows watched to their last episode come back to Continue Watching when a new one is out.
	scheduleNewEpisodeChecks();
	startOnline();
	scheduleNextAirs();

	// New full games from the official replay channels join Live TV → Replays, every 3 hours.
	scheduleNewReplays();

	// Downloads left unfinished when Catalog closed carry on.
	resumeDownloads();

	// Live TV and Replays preloaded right after startup so clicking Live TV opens immediately,
	// and refreshed every 10 minutes while someone is using Catalog (and at once when they come
	// back): the games with their logos and scores, the channels, Pluto TV and the replays.
	const warmLive = () => {
		liveGuide(30_000).catch(() => {});
		plutoLiveGuide().catch(() => {});
		// The sites' recent replays read (and the newest tried ahead, so the ones that don't play
		// yet aren't listed). The big official channel list is made ready when Live TV opens:
		// building it at startup held up the first page's answer for a moment.
		checkNewReplays().catch(() => {});
		warmChannelReplays();
	};
	whileInUse(warmLive, 10 * 60 * 1000, 500);

	// Pre-solve Showbox's Cloudflare check in the background shortly after startup and refresh
	// every 25 minutes (before its ~30-minute pass expires) so title pages don't show a refusal.
	setTimeout(() => void warmShowboxSession(), 3_000).unref?.();
	setInterval(() => void warmShowboxSession(), 25 * 60 * 1000).unref?.();

	// YouTube's mobile website for phones, on Catalog's port + 1 (src/lib/server/youtubePhone.ts).
	startYouTubeForPhones();

	// A renewed Showbox sign-in in the app's window is saved, shortly after opening and twice a day.
	setTimeout(keepShowboxSigninFresh, 30 * 1000).unref?.();
	setInterval(keepShowboxSigninFresh, 12 * 60 * 60 * 1000).unref?.();

	// Nyaa's wishlist (sources/nyaa.ts): episodes nobody was sharing, looked for again every 6 hours.
	setTimeout(() => void checkNyaaWishes().catch(() => {}), 2 * 60 * 1000).unref?.();
	setInterval(() => void checkNyaaWishes().catch(() => {}), 60 * 60 * 1000).unref?.();

	// Errors the desktop app or this server hit (main-errors.log) go out as a problem report.
	setTimeout(reportMainErrors, 3 * 60 * 1000).unref?.();
	setInterval(reportMainErrors, 6 * 60 * 60 * 1000).unref?.();

	// Taking inventory carries on if it was going when this server stopped by an error.
	resumeInventory();

	// Friends' profile songs kept on this computer ahead of time (src/lib/server/profileSongs.ts).
	scheduleSongsAhead();
}

// Started by the desktop app: when that app goes — closed, updated, crashed — go with it.
// A server left behind keeps port 4173, so the next Catalog either can't start its own or
// ends up showing the old version's pages through this one. (Database writes are
// synchronous, so this can't land in the middle of one.)
if (typeof process.send === 'function') process.on('disconnect', closeAndExit);

/** Icons and the web manifest stay reachable so "Add to Home Screen" works. */
// catalog-tv.apk: the TV's Downloader app fetches it before the TV could ever enter a PIN.
// /api/roku/hello and /api/roku/login: the Roku app asks whether there's a PIN, then sends it.
// /sw.js and /offline.html: the phone app's offline page, which opens with no connection at all.
const PUBLIC_PATHS = ['/phone', '/manifest.webmanifest', '/sw.js', '/offline.html', '/favicon.ico', '/api/diagnostics', '/api/watch/save-token', '/api/watch/debug', '/catalog-tv.apk', '/api/roku/hello', '/api/roku/login'];
const isPublic = (path: string) => PUBLIC_PATHS.includes(path) || path.startsWith('/icon');

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** An API error wording, not a screen line (kept out of the translation dictionaries). */
const diag = (text: string) => text;

/**
 * Our own cross-site check, replacing the built-in one.
 *
 * The built-in check compares the browser's Origin against the full address the
 * server thinks it has — including the protocol, which it has to guess, and
 * guesses wrong for a plain http app. So we compare **hosts** instead.
 *
 * This still does the job that matters: a form posted by some other website
 * carries that site's Origin, which won't match the address your browser
 * actually connected to, and gets rejected. But reaching the app at
 * 127.0.0.1, at your wifi address, or over Tailscale all work, because in each
 * case the Origin host is the host you asked for.
 *
 * Whatever the request says it carries: until 2026-12-23 only forms were looked at,
 * and a page can send JSON without naming it, which no browser asks about first.
 * With no PIN, any website open on this computer could have changed the library.
 */
function checkSameOrigin(event: RequestEvent): void {
	const { request, url } = event;

	if (!WRITE_METHODS.has(request.method)) {
		// Some answers do something (open a window, start a lookup): not for another website's page either.
		if (url.pathname.startsWith('/api/') && request.headers.get('sec-fetch-site') === 'cross-site') error(403, 'Blocked a request from another website.');
		return;
	}

	const origin = request.headers.get('origin');

	// Browsers always send Origin with a cross-origin write. A request without
	// one didn't come from a page, so there's nothing to forge.
	if (!origin) return;

	let originHost: string;
	try {
		originHost = new URL(origin).host;
	} catch {
		error(403, 'Blocked a request with an unreadable origin.');
	}

	// (Something in front, like Tailscale Serve, may say itself which name was asked for. A website can't add that header.)
	if (originHost !== url.host && originHost !== request.headers.get('x-forwarded-host')) {
		error(403, `Blocked a request from ${originHost}.`);
	}
}

/**
 * Visits must call this computer by a name people use for it: an IP address, localhost, a name
 * with no dots ("desktop-pc"), or a home-network or Tailscale name (.local, .lan, .home, .ts.net…).
 * A website can point its own name at this computer after its page has loaded (DNS rebinding) and
 * then read Catalog as if Catalog were part of that website; its visits still carry the website's
 * name, so they're refused here (2026-11-16).
 */
const HOME_NAMES = /\.(local|lan|home|home\.arpa|internal|localdomain|localhost|test|ts\.net)$/i;
function hostAllowed(hostHeader: string | null): boolean {
	if (!hostHeader) return true;
	if (hostHeader.startsWith('[')) return true; // an IPv6 address
	const name = hostHeader.replace(/:\d+$/, '').toLowerCase();
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;
	return name === 'localhost' || !name.includes('.') || HOME_NAMES.test(name);
}

/** The profile a device picked (its catalog_profile cookie), if it still exists. */
function chosenProfile(event: RequestEvent): number | null {
	const value = event.cookies.get('catalog_profile');
	if (value === undefined || !/^\d+$/.test(value)) return null;
	const chosen = Number(value);
	return Number.isInteger(chosen) && profileExists(chosen) ? chosen : null;
}

/**
 * The profile a remote device (TV or phone) acts as: the one it picked, or the owner only in a
 * one-person library that has never picked. A cookie naming a profile that's gone, or a device with
 * several people and none picked, is NO_PROFILE: it must never quietly become the owner's library.
 */
function remoteProfile(event: RequestEvent): number {
	if (event.cookies.get('catalog_profile') !== undefined) return chosenProfile(event) ?? NO_PROFILE;
	return listProfiles().length > 1 ? NO_PROFILE : MAIN_PROFILE;
}

/**
 * Who's watching: a TV's or a phone's chosen profile (its catalog_profile cookie). The TV layout
 * previewed on a computer counts as a TV until you leave it for another page, so the computer's
 * own Catalog is always the owner's.
 */
function profileFor(event: RequestEvent): number {
	const path = event.url.pathname;
	const fromTv = /CatalogTV\//.test(event.request.headers.get('user-agent') ?? '');
	let previewing = false;
	if (!fromTv) {
		if (path === '/tv' || path.startsWith('/tv/')) {
			event.cookies.set('catalog_tv_preview', '1', { path: '/', httpOnly: true, sameSite: 'lax', secure: false });
			previewing = true;
		} else if (event.cookies.get('catalog_tv_preview')) {
			if (path.startsWith('/api/') || path === '/watch') previewing = true;
			else event.cookies.delete('catalog_tv_preview', { path: '/', secure: false });
		}
	}
	const local = onThisComputer(event);
	if (fromTv || previewing) {
		// Whoever was picked on this TV, in either layout. The normal layout used to always be the
		// owner's: it shows the same profile picture and "Who's watching?" as a phone, so picking
		// someone there did nothing (a family TV, 2026-11-13), and every Roku profile saw the
		// owner's library (2026-11-08).
		return local ? (chosenProfile(event) ?? MAIN_PROFILE) : remoteProfile(event);
	}
	// A phone (or another computer): whoever was picked on it.
	if (local) return MAIN_PROFILE;
	return remoteProfile(event);
}

/** What a phone or TV with no valid profile may still open: picking someone, PIN, app files. */
function pickingProfileAllowed(path: string): boolean {
	const isData = path.endsWith('/__data.json');
	const page = isData ? path.slice(0, -'/__data.json'.length) || '/' : path;
	if (page === '/profiles' || page.startsWith('/profiles/')) return true;
	if (page === '/tv/profiles' || page.startsWith('/tv/profiles/')) return true;
	if (page === '/login' || page === '/welcome') return true;
	if (path === '/api/profiles' || path === '/api/roku/profiles') return true;
	if (path === '/_app' || path.startsWith('/_app/')) return true;
	// A page's data request isn't a static file: only the picker routes above may have theirs.
	if (isData) return false;
	if (!path.startsWith('/api/') && /\.[a-z0-9]+$/i.test(path)) return true;
	if (isPublic(path)) return true;
	return false;
}

/**
 * A phone's first visit, with more than one person in the house: "Who's watching?" first
 * (/profiles), once; the answer is kept on that phone. Not the TVs (they have their own), not
 * the computer Catalog runs on, and not for the app's own requests.
 */
function mustPickProfile(event: RequestEvent): boolean {
	const path = event.url.pathname;
	if (event.request.method !== 'GET') return false;
	if (/^\/(api|profiles|login|welcome|tv|_app)(\/|$)/.test(path) || isPublic(path) || /\.[a-z0-9]+$/i.test(path)) return false;
	if (/CatalogTV\//.test(event.request.headers.get('user-agent') ?? '') || event.cookies.get('catalog_tv_preview')) return false;
	if (onThisComputer(event) || chosenProfile(event) !== null) return false;
	return listProfiles().length > 1;
}

/**
 * Runs before every request: the cross-site check, then the PIN lock. When no
 * PIN is set the lock does nothing at all — it's opt-in from Settings.
 */
export const handle: Handle = async ({ event, resolve }) => {
	// Catalog's server only speaks plain http, but the packed server guesses https for every
	// request unless told otherwise. So url.origin said https://, and everything built from it
	// broke: the Roku's pages ask this server for things at url.origin and hand the Roku addresses
	// made from it ("Couldn't find that to play" for every title, 2026-11-08). The dev server
	// guessed right, which is how it was missed. Kept as https only when something in front
	// (Tailscale Serve, say) says the visit really was https.
	event.url.protocol = event.request.headers.get('x-forwarded-proto') === 'https' ? 'https:' : 'http:';
	if (!hostAllowed(event.request.headers.get('host'))) error(403, "Catalog only answers to this computer's own addresses.");
	checkSameOrigin(event);
	noteOwnAddress(event.url);
	// Someone is using this Catalog (a page, the player, a TV): online syncing keeps its quick pace.
	// (The pages' own checks for messages and friends don't count, or they'd keep it awake.)
	if (!event.url.pathname.startsWith('/api/online')) noteInUse();
	if (
		(event.request.headers.get('accept') ?? '').includes('text/html') &&
		!event.url.pathname.startsWith('/settings/owner')
	) {
		noteUserActivity();
	}
	// A Fire TV opening Catalog: remembered, so Settings can install the TV app on it from here.
	const agent = event.request.headers.get('user-agent') ?? '';
	if (agent.includes('CatalogTV/')) {
		try {
			noteFireTv(event.getClientAddress(), agent);
		} catch {}
	}

	const settingsNow = readSettings();
	const theme = settingsNow.theme;
	// The Custom theme's colours, and the fonts, sizes and corners picked (look.ts), go on the page
	// itself, so it never flashes the default first.
	const look = readLook(settingsNow.look);
	const style = [theme === 'custom' ? customThemeCss(readCustomTheme(settingsNow.customTheme)) : '', lookCss(look)].filter(Boolean).join('; ');
	const themeAttrs =
		(theme ? ` data-theme="${theme}"` : '') + (look.motion === 'reduced' ? ' data-motion="reduced"' : '') + (style ? ` style="${style.replace(/"/g, "'")}"` : '');
	const fontsUrl = lookFontsUrl(look);
	const fontFaces = lookFontFaces(look);
	const fontsLink = (fontFaces ? `<style id="look-custom-fonts">${fontFaces}</style>` : '') + (fontsUrl ? `<link id="look-fonts" rel="stylesheet" href="${fontsUrl}" />` : '');
	const resolveWith = async (e: typeof event, pdfProfile?: number, pickedProfile?: number) => {
		const started = performance.now();
		const who = pdfProfile ?? pickedProfile ?? profileFor(e);
		// Notes are private to the owner profile, and only on the computer Catalog runs on or a device that explicitly picked the owner: a new phone or TV with no profile cookie is not the owner. Family phones and TVs don't see them.
		const path = e.url.pathname;
		const notesOwner = onThisComputer(e) || chosenProfile(e) === MAIN_PROFILE;
		e.locals.notesAllowed = notesOwner;
		if ((who !== MAIN_PROFILE || !notesOwner) && (path.startsWith('/notes') || path.startsWith('/api/notes'))) {
			if (path.startsWith('/api/') || e.isDataRequest)
				return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
			redirect(303, '/?library=1');
		}
		// Someone using Catalog as this profile: friends see them online (online.ts noteHere).
		if (who !== NO_PROFILE && !e.url.pathname.startsWith('/api/online')) noteHere(who);
		const response = await withProfile(who, () =>
			reportContext.run({ ...reportMedia(e.url), screen: reportDevice(e.request), page: e.route.id ?? e.url.pathname }, () => resolve(e, {
				transformPageChunk: ({ html }) => {
					if (themeAttrs) html = html.replace('<html lang="en">', `<html lang="en"${themeAttrs}>`);
					// The profile's language (Settings → Language): the page says so, Arabic reads right to left, and
					// the words wait hidden (at most a moment, app.css) until the root layout has put them in it.
					const words = languagePrefs();
					if (words.app !== 'en') {
						const rtl = languageByCode(words.app)?.rtl && words.rtlLayout ? ' dir="rtl"' : '';
						html = html.replace('<html lang="en"', `<html lang="${words.app}" data-translating${rtl}`);
					}
					return fontsLink ? html.replace('</head>', `${fontsLink}</head>`) : html;
				}
			}))
		);
		if (response.status >= 500) reportAnswer(e.route.id ?? e.url.pathname, response, { ...reportScreen(e.request), ...reportMedia(e.url), page: e.url.pathname });
		// How long this computer took over a page's data, for a TV's slow-page report (problemReport.ts
		// watchSlowPages): it tells a slow computer from a slow Wi-Fi.
		if (e.isDataRequest) {
			try {
				response.headers.set('Server-Timing', `app;dur=${Math.round(performance.now() - started)}`);
			} catch {
				// (A response whose headers can't be changed goes as it is.)
			}
		}
		return response;
	};

	// A brand-new copy of Catalog says hello before it shows an empty library.
	// Answering the welcome screen is what turns this off, permanently.
	if (
		setupNeeded() &&
		event.url.pathname !== '/welcome' &&
		!isPublic(event.url.pathname) &&
		!event.url.pathname.startsWith('/api/')
	) {
		redirect(303, '/welcome');
	}

	/**
	 * The hidden window that renders a PDF carries no cookies, so with a PIN
	 * set it would be redirected to the login page and we'd produce a PDF of
	 * that. Its one-time token gets it past the lock, once.
	 */
	const pdfToken = event.url.searchParams.get('pdfToken');
	const pdfProfile = pdfToken ? consumePdfToken(pdfToken) : null;
	if (pdfProfile !== null) return resolveWith(event, pdfProfile);

	if (pinIsSet() && !isPublic(event.url.pathname)) {
		const onLoginPage = event.url.pathname === '/login';
		const signedIn = event.cookies.get('catalog_auth') === sessionToken();

		if (!signedIn && !onLoginPage) {
			const next = event.url.pathname + event.url.search;
			redirect(303, `/login?next=${encodeURIComponent(next)}`);
		}

		if (signedIn && onLoginPage) redirect(303, '/');
	}

	if (mustPickProfile(event)) {
		let next = event.url.pathname.replace(/\/__data\.json$/, '') + event.url.search;
		if (next === '/' && readSettings().openOn !== 'library') next = '/new';
		redirect(303, `/profiles?next=${encodeURIComponent(next)}`);
	}

	// Who this request is for, worked out once (it may set/clear the TV-preview cookie).
	const who = profileFor(event);
	// A phone or TV with no valid profile picked (a deleted one, or several people and none chosen):
	// it can only pick someone or sign in, never read or change the owner's library.
	if (who === NO_PROFILE && !pickingProfileAllowed(event.url.pathname)) {
		if (event.url.pathname.startsWith('/api/') || event.request.method !== 'GET') {
			return new Response(JSON.stringify({ error: diag('Pick who is watching first.') }), {
				status: 403,
				headers: { 'Content-Type': 'application/json; charset=utf-8' }
			});
		}
		const next = event.url.pathname.replace(/\/__data\.json$/, '') + event.url.search;
		const fromTv = /CatalogTV\//.test(event.request.headers.get('user-agent') ?? '') || Boolean(event.cookies.get('catalog_tv_preview'));
		redirect(303, fromTv ? '/tv/profiles' : `/profiles?next=${encodeURIComponent(next)}`);
	}

	// "Hide manga everywhere": its APIs (search, library, progress, download, page proxies) answer
	// as hidden too, not only the pages that call them (the Add page used to keep searching manga).
	// (After the PIN and profile checks: a signed-out client learns nothing of the switches.)
	if (settingsNow.hideManga === '1' && /^\/api\/manga(?:\/|$)/.test(event.url.pathname)) {
		return new Response(JSON.stringify({ error: diag('Manga is hidden.') }), {
			status: 403,
			headers: { 'Content-Type': 'application/json; charset=utf-8' }
		});
	}
	// Guess the Anime's rounds, names and audio too.
	if (settingsNow.hideAnime === '1' && /^\/api\/catasong\/anime(?:\/|$)/.test(event.url.pathname)) {
		return new Response(JSON.stringify({ error: diag('Anime is hidden.') }), {
			status: 403,
			headers: { 'Content-Type': 'application/json; charset=utf-8' }
		});
	}

	return resolveWith(event, undefined, who);
};

/**
 * A page or request that failed on the server (what a TV or phone shows as an error page): sent
 * to the owner as a problem report too, saying which screen asked. Only unexpected failures come
 * here; ones Catalog answers on purpose (not found, a refused PIN) don't, and nor do 404s.
 */
export const handleError: HandleServerError = ({ error: err, event, status }) => {
	// The client closed the tab or left the page before it got its answer: not a fault.
	if (clientGone(err, event.request.signal)) return;
	console.error(err);
	if (status < 500) return;
	const message = err instanceof Error ? err.message : String(err);
	// The library file itself in trouble fails every page: one report, not one for each (16 on 2026-12-13).
	const library = /malformed|disk i\/o error|disk is full|not a database|readonly database/i.test(message);
	try {
		reportProblem('error', (library ? `Library file: ${message}` : `Server error: ${event.route.id ?? event.url.pathname}`).slice(0, 160), {
			...reportScreen(event.request),
			...reportMedia(event.url),
			status,
			error: message.slice(0, 500),
			stack: err instanceof Error ? String(err.stack ?? '').slice(0, 1500) : '',
			page: event.url.pathname
		});
	} catch {}
};
