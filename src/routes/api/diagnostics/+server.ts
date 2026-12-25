import { json } from '@sveltejs/kit';
import { secureDnsStats } from '$lib/server/secureDns';
import { existsSync, statSync } from 'node:fs';
import { dbPath, dataDir } from '$lib/server/db';
import { readSettings, sessionToken } from '$lib/server/settings';
import { onThisComputer } from '$lib/server/profile';
import type { RequestHandler } from './$types';
import { slowRequests } from '$lib/server/slowRequests';
import { LIVE_SITES } from '$lib/server/liveGames';
import { recentLiveTries } from '$lib/server/liveTries';
import { playbackStops } from '$lib/server/playbackLog';
import { lineState } from '$lib/server/lineRoom';
import { speechJobs } from '$lib/server/heardSpeech';
import { storageReports } from '$lib/server/storageHealth';
import { caughtUpSummary } from '$lib/server/db/queries';
import { pushState } from '$lib/server/onlinePush';
import { newEpisodeFetches } from '$lib/server/newEpisodes';
import { youtubePhoneStatus } from '$lib/server/youtubePhone';
import { lastLibrarySync, libraryProfiles } from '$lib/server/librarySync';
import { mainErrors } from '$lib/server/mainErrors';
import { inventoryStatus } from '$lib/server/inventory';

const describe = (path: string) => {
	if (!existsSync(path)) return { path, exists: false };
	const stat = statSync(path);
	return { path, exists: true, bytes: stat.size, modified: stat.mtime.toISOString() };
};

/**
 * Says where the app is actually reading and writing, and how its parts are doing. Never the API key,
 * never the PIN.
 *
 * Reachable without the PIN, because you need it most when the PIN is the thing
 * misbehaving. What people watch is in it by now, though: with a PIN set, another device
 * that hasn't given it only gets the yes and no answers.
 */
export const GET: RequestHandler = async ({ request, cookies, getClientAddress }) => {
	const settings = readSettings();
	const library = describe(dbPath);
	const basics = { hasTmdbKey: Boolean(settings.tmdbApiKey), hasPin: Boolean(settings.pinHash), hasSalt: Boolean(settings.salt) };
	if (settings.pinHash && !onThisComputer({ request, getClientAddress }) && cookies.get('catalog_auth') !== sessionToken()) {
		return json({ ...basics, library: { ...library, path: undefined }, more: 'On the computer Catalog runs on, or after giving the PIN.' });
	}
	const { torrentStats } = await import('$lib/server/torrents');

	return json({
		// The desktop app started without graphics acceleration (its window drew nothing: main.cjs).
		graphicsOff: process.env.CATALOG_GRAPHICS_OFF === '1',
		// Errors the desktop app's main process didn't catch (main-errors.log), newest first.
		mainErrors: mainErrors(),
		// Live Inventory scan progress & per-source rates (counts/rates only, no titles or secrets).
		inventory: inventoryStatus(),
		// Names looked up over HTTPS (Cloudflare/Google) vs. falling back to the computer's DNS (secureDns.ts).
		secureDns: secureDnsStats,
		// News from the meeting point the moment it happens (onlinePush.ts): socket open, screens listening, failed tries.
		onlinePush: pushState(),
		// Outside requests that took over two seconds or were refused, newest first (site and path only).
		slowRequests: slowRequests(),
		// Live TV's sites: how many games each has, from when, and why the last ask failed; and the last tries at channels.
		liveTv: { ...Object.fromEntries(LIVE_SITES.map((site) => [site.name, site.state()])), recentTries: recentLiveTries() },
		// Times a video stopped to load, with what was going on (playbackLog.ts), newest first.
		playbackStops: playbackStops().slice(0, 20),
		// The line's usual and last answer time, and whether downloads ahead are giving way to what else is on it (lineRoom.ts).
		line: lineState(),
		// TVs' asks for the computer to hear a sound track for subtitle timing, and how each went (heardSpeech.ts).
		speechJobs: speechJobs(),
		// Whether each screen's browser kept what pages remember since its last start (storage-health).
		storage: storageReports(),
		// Shows watched to their last episode, and new episodes found for them (newEpisodes.ts).
		caughtUp: caughtUpSummary(),
		// New episodes fetched onto this computer before anyone plays them (newEpisodes.ts).
		newEpisodeFetches: newEpisodeFetches(),
		// YouTube's mobile website for phones (youtubePhone.ts): its port, whether the computer's account is in use, counts.
		youtubePhone: youtubePhoneStatus(),
		// Libraries kept in step between one person's computers (librarySync.ts): which profiles, and each one's last round.
		librarySync: { profiles: libraryProfiles(), last: Object.fromEntries(lastLibrarySync) },
		// Nyaa (sources/nyaa.ts): only through a debrid service, so `torrents` (opened here) should stay empty.
		nyaa: { on: settings.nyaa === '1', throughDebrid: Boolean(settings.debridService && settings.debridKey), torrents: torrentStats() },
		settingsStoredIn: 'settings table inside library.db',
		cwd: process.cwd(),
		appdata: process.env.APPDATA ?? null,
		catalogDbEnv: process.env.CATALOG_DB ?? null,
		dataDir,
		library,
		...basics
	});
};
