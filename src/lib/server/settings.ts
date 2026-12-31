import { readFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { db, dataDir } from './db';

/**
 * Settings live in the database, in their own table.
 *
 * They used to be a settings.json file next to it, and that file kept losing
 * writes — the app would report a key as saved while the file on disk said
 * otherwise. The database has never lost anything, so settings now live where
 * the data does.
 *
 * The key still stays out of your backups: backup.mjs exports the library
 * tables and deliberately skips this one.
 */
db.exec(`
	CREATE TABLE IF NOT EXISTS settings (
		key   TEXT PRIMARY KEY,
		value TEXT NOT NULL
	);
`);

// The alternate wording's setting had another name before (2026-11-04): whoever had it on keeps it
// on, with no code to enter. (The old name is written encoded, like the wording itself.)
db.prepare("UPDATE OR IGNORE settings SET key = 'altMode' WHERE key = ?").run(atob('cG9pc29uTW9kZQ=='));

// The accent colour was maroon (#8c2f39) until 4.0.0, and pressing Reset (or saving it) wrote that
// colour down, so a Catalog updated from then kept maroon instead of the pink (src/lib/accent.ts;
// a friend's Catalog, 2026-11-14). Moved to the pink once; Maroon is still in the list for anyone
// who wants it back. (Here, not with db/index.ts's fixes: this table is made here.)
if (!db.prepare("SELECT 1 FROM one_time_fixes WHERE name = 'accent-old-maroon-to-pink'").get()) {
	db.prepare("UPDATE settings SET value = '#e994c2' WHERE key = 'accentColor' AND lower(trim(value)) = '#8c2f39'").run();
	db.prepare("INSERT INTO one_time_fixes (name, done_at) VALUES ('accent-old-maroon-to-pink', datetime('now'))").run();
}

export type Settings = {
	/** Free key from themoviedb.org. Without it, only anime search works. */
	tmdbApiKey?: string;
	/** Free key from omdbapi.com. Optional — adds IMDb and Rotten Tomatoes. */
	omdbApiKey?: string;
	/** Optional. When set, the app asks for it before showing anything. */
	pinHash?: string;
	/** Random per-install value, so a PIN cookie can't be guessed. */
	salt?: string;
	/** Hex colour used for buttons, links and highlights. */
	accentColor?: string;
	/** Set once the welcome screen has been answered, so it stops appearing. */
	setupDone?: string;
	/** Set when you ask not to be told about updates any more. */
	updatePromptOff?: string;
	/** Sort options you've turned off, comma separated. */
	hiddenSorts?: string;
	/** The library's status, sort, tag and year choices, as a query string — kept until changed. */
	libraryView?: string;
	/** Tabs you've hidden (category slugs, "watching", "friends", "orders", "notes"), comma separated. */
	hiddenTabs?: string;
	/** Browse tabs hidden by choice (movies, tv, anime, comics, actors), comma separated. */
	hiddenBrowse?: string;
	/** '1': manga is hidden everywhere (Browse, Home, search and the library). */
	hideManga?: string;
	/** '1': anime is hidden everywhere (Browse, Home, search and the library). */
	hideAnime?: string;
	/** The library's stat cards hidden by right-click ('watched' or a category's slug), apart from the sidebar's tabs. */
	hiddenTiles?: string;
	hiddenSections?: string;
	sectionOrder?: string;
	/** What the Home hero slideshow shows: all, anime, movies, shows, cinemas, streaming. */
	homeHero?: string;
	homeHeroSize?: string;
	homeLogos?: string;
	titleBackdropSize?: string;
	/** Friends' "watched lately" (FriendsFeed.svelte): its posters' size (small, medium, large), and whose it shows (account ids, comma separated; empty: everyone's). */
	friendsFeedSize?: string;
	friendsFeedPeople?: string;
	/** The library tabs in the order you dragged them into, comma separated. */
	tabOrder?: string;
	/** How the notes list is ordered: updated (default), created, title, or manual (dragged; notesOrder). */
	notesSort?: string;
	/** The dragged order of the notes, ids as JSON, first first. */
	notesOrder?: string;
	/** Two-letter country for "where to watch". Blank means use this PC's. */
	watchRegion?: string;
	/** Theme override: light, dark, black, custom. Empty means follow the OS. */
	theme?: string;
	/** The Custom theme's colours, as JSON of hex codes (src/lib/customTheme.ts). */
	customTheme?: string;
	/** Fonts, text size, corners, poster size and motion (look.ts), as JSON. */
	look?: string;
	/** Home's sections hidden by right-click (keys in routes/new/+page.svelte). */
	hiddenHome?: string;
	/** The years' Wrapped each profile took off its Home (src/lib/server/wrapped.ts), as JSON. */
	wrappedHidden?: string;
	/** Serialised febbox cookies — stored after login, or pasted by a friend. */
	febboxToken?: string;
	/** A debrid service (src/lib/server/sources/debrid.ts): which one, and its API key (Settings → Services). */
	debridService?: string;
	/** '1': Nyaa's anime torrents as a copy of every anime episode and film (sources/nyaa.ts, Settings → Services). */
	nyaa?: string;
	debridKey?: string;
	/** Stremio addons (src/lib/server/sources/addons.ts), as a JSON list. Their links can hold someone's keys. */
	stremioAddons?: string;
	/** More Febbox accounts' sign-ins (src/lib/server/febboxAccounts.ts), as a JSON list. */
	febboxMore?: string;
	/** Taking inventory (Settings → Owner) carries on when Catalog opens: 'top' or 'all' (src/lib/server/inventory.ts). */
	inventoryOn?: string;
	/** Last picked Inventory scope ('top' or 'all'), preserved across Stop and app restarts. */
	inventoryScope?: string;
	/** Each Febbox account's name or email as Febbox shows it, by account (febboxAccountOf), as JSON. */
	febboxNames?: string;
	/** The Random window's choices (src/routes/api/browse/random), as JSON { kind, deep, library }. */
	randomPrefs?: string;
	/** Nicknames for friends, per profile (src/lib/server/friendNicknames.ts), as JSON. */
	friendNicknames?: string;
	/** '0' centres the layout; otherwise (the default) it stretches edge-to-edge. */
	wideLayout?: string;
	/** Your ratings as 5 stars (default) or 10 (Settings → Personalization → Ratings); stored out of 10 either way. */
	ratingStars?: string;
	/** '0' turns off the sidebar with the library's sections, Browse and Settings (on by default). */
	sideNav?: string;
	/** '0' turns the themed Windows title bar off; unset or '1' leaves it on (src/lib/titleBar.svelte.ts). */
	titleBar?: string;
	/** A #rrggbb colour for the Windows title bar instead of the theme's paper/ink (Settings → Personalization). */
	titleBarColor?: string;
	/** Settings → Library: how many MB Catalog may keep to load things faster (src/lib/server/storage.ts). */
	storageLimitMb?: string;
	/** Settings → Library: how many GB the episodes downloaded ahead may take (episodeDownloads.ts). */
	downloadsAheadGb?: string;
	/** '0': friends' profile theme songs aren't kept on this computer (Settings → Storage); your own still is. */
	friendSongsAhead?: string;
	/** When '1', the alternate wording is on (src/lib/altText.ts; Settings → Personalization → Code). */
	altMode?: string;
	/** A picture behind the pages (Settings → Personalization): its "/media/…" address. */
	backgroundImage?: string;
	/** The last pictures picked for the background, the logo, the app icon and each profile (src/lib/server/recentPictures.ts), as JSON. */
	recentPictures?: string;
	/** How far the picture fades toward the theme's background, 0–90 (%). 55 when unset. */
	backgroundDim?: string;
	/** How blurred the picture is, 0–20 (px). 0 when unset. */
	backgroundBlur?: string;
	/** The logo (Settings → Personalization → Logo, src/lib/logo.ts): 'words' or 'picture'; unset is Catalog's own. */
	logoKind?: string;
	/** The logo's own words, when logoKind is 'words'. */
	logoWords?: string;
	/** The logo picture's "/media/…" address, when logoKind is 'picture'. */
	logoImage?: string;
	/** The background picture's place and zoom, as JSON (src/lib/pictureFit.ts). */
	backgroundFit?: string;
	/** The logo picture's size (percent) and how far it's moved (percent of its size): src/lib/logo.ts. */
	logoSize?: string;
	logoX?: string;
	logoY?: string;
	/** The pink circle's color in Catalog's own logo, #rrggbb; unset keeps the theme's pink. */
	logoDot?: string;
	/** The app icon (Settings → Personalization → App icon), as JSON (src/lib/logo.ts AppIconChoice). */
	appIcon?: string;
	/** SubDL's key and its "seen" mark: no longer used (SubDL dropped 2026-10-20), cleared at start-up. */
	subdlApiKey?: string;
	subdlSeen?: string;
	/** '1' when YouTube on the computer opens over all of Catalog's window instead of its own (the YouTube page's switch). */
	youtubeInside?: string;
	youtubeWall?: string;
	/** 'full' when the TV app shows the normal layout instead of the TV one (Settings → TV and phones). */
	tvLayout?: string;
	/** '1' to connect Tailscale when Catalog opens (Settings → TV and phones). */
	tailscaleWithCatalog?: string;
	openOn?: 'new' | 'library';
	/** '1' to install a downloaded update by itself at night (Settings → Updates). Off unless turned on. */
	nightUpdate?: string;
	/** The hour (0–23) it's installed at; 4 when unset. */
	nightUpdateHour?: string;
	/** The day (YYYY-MM-DD) it last tried, so it tries once a night at most. */
	nightUpdateTried?: string;
	/*
	 * Catalog online (src/lib/server/online.ts): this computer's place at the meeting point and its
	 * key there, the server's address when it isn't the built-in one, the name this computer goes
	 * by, and the owner's key for reading problem reports.
	 */
	onlineHouse?: string;
	onlineKey?: string;
	onlineUrl?: string;
	onlineName?: string;
	onlineAdminKey?: string;
	ownerSessionHash?: string;
	/** The problem reports the owner has looked through: a JSON list of their numbers (kept on this computer). */
	onlineReportsReviewed?: string;
	/** Which background/logo picture went up for friends' "Try their look", and its number per account (server/lookPictures.ts). */
	onlineLookPictures?: string;
	/** Time of the newest desktop-app error already sent as a problem report (mainErrors.ts). */
	mainErrorsReported?: string;
	/** The version whose What's new card was last shown and closed (whatsNewCard.ts). */
	whatsNewSeen?: string;
	/** '0' turns each off: problem reports, sharing what's watched with friends, timings shared between houses. */
	onlineReports?: string;
	onlineShare?: string;
	onlineShared?: string;
	/**
	 * '0': friends may not watch along with what's playing here. On unless turned off since
	 * 2026-11-15 (owner: friends' "Watch it too" should be watching along); before that '1' was on.
	 */
	onlineAlong?: string;
	/** '0': when someone in this screen's room starts something, "Join?" is asked first. Otherwise it opens here by itself. */
	onlineAutoJoin?: string;
	/** '1': the round chat button in the corner. Messages pop up either way. */
	onlineChatButton?: string;
	onlineHideButton?: string;
	onlineHiddenTitles?: string;
	/** Each profile's status beside My profile, as JSON ({"0":"invisible"}); online when left out (online.ts statusOf). */
	onlineStatus?: string;
	/** This computer's key for Fire TVs' developer connection (fireTvInstall.ts). Never leaves the computer. */
	fireTvKey?: string;
	/**
	 * Each Roku's developer password, by its serial number (JSON: serial → { password, name, address,
	 * refused }). Kept so Catalog can update the Roku app by itself (rokuInstall.ts updateRokuIfOld).
	 * Never leaves the computer.
	 */
	rokuPasswords?: string;
	/** Fire TVs seen opening Catalog, and their names once installed on (JSON: address → { seen, name }). */
	fireTvKnown?: string;
	/** '1': taken offline for now. The computer's place and key are kept, so it's the same people when it comes back. */
	onlineOff?: string;
	/**
	 * Before 2026-11-14 night: the profiles that had progress / library sync turned on (JSON lists).
	 * Both are on for every profile now unless turned off (`onlineSyncOff`, `onlineLibraryOff`), so
	 * these are no longer read.
	 */
	onlineSync?: string;
	onlineLibrary?: string;
	/** The profiles that turned progress sync off (a JSON list), and where each profile's sync has got to. */
	onlineSyncOff?: string;
	onlineSyncState?: string;
	/** The profiles that turned library sync off (a JSON list; librarySync.ts), and where each one's has got to. */
	onlineLibraryOff?: string;
	onlineLibraryState?: string;
	/** Where each profile's own lists have got to, kept in step between its computers (listsOnline.ts), as JSON. */
	onlineListState?: string;
	/** Deleted profiles whose shared lists still need taking off the server (listsOnline.ts), as a JSON list of ids. */
	onlineListWithdraw?: string;
	/** '0': titles removed on one computer are left alone on this one (on unless turned off). */
	onlineRemovals?: string;
	/** Catasong's Guess the Anime: best streak per level, as JSON ({"easy":7}). catasong/anime.ts. */
	catasongAnimeBest?: string;
	/** Catasong daily songs: today's guesses per genre (JSON { date, plays }), catasong/daily.ts. */
	catasongToday?: string;
	/** Catasong daily songs: days played, won and the streak per genre (JSON). */
	catasongStats?: string;
	/** Catasong's volume, 0–1 (lib/catasong/player.svelte.ts); 0.4 when left out. */
	catasongVolume?: string;
	/** Catasong Endless: best streak per genre (JSON). */
	catasongEndlessBest?: string;
	/** Guess the Movie: today's guesses (JSON { date, play }), catasong/movie.ts. */
	movieToday?: string;
	/** Guess the Movie: days played and won, the streak, and wins by frame (JSON). */
	movieStats?: string;
	/** Guess the Movie Endless: best streak per level (JSON). */
	movieEndlessBest?: string;
	/**
	 * The games' best streaks per profile and board ({"0": {"anisong|easy|choice": 7}}), each profile's
	 * daily-game state (catasongToday/Stats, movieToday/Stats by profile), and the day every streak was
	 * reset. gameScores.ts; the five settings above are only read once, by that reset.
	 */
	gameBests?: string;
	gamesByProfile?: string;
	discordPresenceByProfile?: string;
	gamesReset?: string;
	/**
	 * '0' enables manual checks for Showbox and AllAnime. Automatic mode skips
	 * AllAnime copies that require interaction. On when unset.
	 */
	autoSolve?: string;
	/** '1': Browse shows 18+ (ecchi, erotic) anime too. Off unless turned on; searching always finds them. */
	browseAdult?: string;
	allowAdultFilter?: string;
	/** Browse tab heading treatment: 'neon' (default) | 'bespoke' | 'chrome' | 'editorial' | 'slash' | 'plain'. */
	browseHeadingStyle?: string;
	/** Browse tab heading color: 'accent' (default, uses user's highlight color) | 'tab' (per-tab) | '#rrggbb'. */
	browseHeadingColor?: string;
	/** '1': Browse lists an anime's films beside it, not only in its Specials tab. */
	browseFilmsApart?: string;
	/** '1': Browse's filter leaves out titles already watched (or manga already read). */
	browseHideWatched?: string;
};

export function readSettings(): Settings {
	const rows = db.prepare('SELECT key, value FROM settings').all() as {
		key: string;
		value: string;
	}[];

	const settings = Object.fromEntries(rows.map((row) => [row.key, row.value])) as Settings;
	// Matcha (test builds only) became Blueprint: read as the new name, so the page isn't left with no theme's colors.
	if (settings.theme === 'matcha') settings.theme = 'blueprint';
	return settings;
}

export function updateSettings(patch: Partial<Settings>): Settings {
	const before = 'febboxToken' in patch || 'febboxMore' in patch ? readSettings() : null;
	const accountBefore = before ? `${febboxAccountOf(before.febboxToken)}|${before.febboxMore ?? ''}` : null;
	const set = db.prepare(
		'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
	);
	const clear = db.prepare('DELETE FROM settings WHERE key = ?');

	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined || value === null || value === '') clear.run(key);
		else set.run(key, String(value));
	}

	const settings = readSettings();
	if (accountBefore !== null && `${febboxAccountOf(settings.febboxToken)}|${settings.febboxMore ?? ''}` !== accountBefore) {
		for (const forget of febboxAccountChanged) forget();
	}
	return settings;
}

/*
 * Another Febbox account signed in (or signed out): what was kept for the one before goes —
 * its daily allowance, and its video links (360p ones, once its allowance was used up). After
 * signing in with another account, Catalog still said the limit had 14 hours to go and played
 * 360p (2026-10-23).
 */
const febboxAccountChanged: (() => void)[] = [];
export function onFebboxAccountChange(forget: () => void): void {
	febboxAccountChanged.push(forget);
}

/**
 * A short name for the Febbox account a sign-in belongs to (never the sign-in itself): its user
 * number from the "ui" cookie, hashed. The same account signing in again keeps its name.
 */
export function febboxAccountOf(token: string | undefined): string {
	if (!token) return '';
	const ui = token.match(/(?:^|;\s*)ui=([^;]+)/)?.[1] ?? '';
	let who = '';
	try {
		who = String(JSON.parse(Buffer.from(ui.split('.')[1] ?? '', 'base64url').toString('utf8'))?.data?.uid ?? '');
	} catch {}
	// (No user number: the sign-in as a whole.)
	return createHash('sha256').update(who || token).digest('hex').slice(0, 12);
}

/** One-time move of an old settings.json into the database. */
function importLegacyFile() {
	const legacy = join(dataDir, 'settings.json');
	if (!existsSync(legacy)) return;

	try {
		const old = JSON.parse(readFileSync(legacy, 'utf8')) as Settings;
		const current = readSettings();

		// Only fill in what the database doesn't already have.
		const patch: Partial<Settings> = {};
		if (old.salt && !current.salt) patch.salt = old.salt;
		if (old.pinHash && !current.pinHash) patch.pinHash = old.pinHash;
		if (old.tmdbApiKey && !current.tmdbApiKey) patch.tmdbApiKey = old.tmdbApiKey;

		if (Object.keys(patch).length > 0) updateSettings(patch);

		// Move it aside so it can't be read again — and so the key isn't left
		// sitting in a loose file.
		renameSync(legacy, `${legacy}.migrated`);
	} catch {
		// A corrupt or unreadable legacy file shouldn't stop the app booting.
	}
}

importLegacyFile();

/* ------------------------------------------------------------------ the PIN */

function getSalt(): string {
	const current = readSettings();
	if (current.salt) return current.salt;

	const salt = randomBytes(16).toString('hex');
	updateSettings({ salt });
	return salt;
}

export const hashPin = (pin: string, salt: string) =>
	createHash('sha256').update(`${salt}:${pin}`).digest('hex');

export function setPin(pin: string | null): void {
	if (!pin) {
		updateSettings({ pinHash: '' });
		return;
	}
	updateSettings({ pinHash: hashPin(pin, getSalt()) });
}

export function pinIsSet(): boolean {
	return Boolean(readSettings().pinHash);
}

export function checkPin(pin: string): boolean {
	const { pinHash, salt } = readSettings();
	if (!pinHash || !salt) return false;
	return hashPin(pin, salt) === pinHash;
}

/**
 * The value in the note-unlock cookie.
 *
 * Separate from the login token so signing in on a device doesn't also open
 * your locked pages — you enter the PIN again for those.
 */
export function notesToken(): string {
	const { pinHash } = readSettings();
	return pinHash ? createHash('sha256').update(`notes:${pinHash}`).digest('hex') : '';
}

/** The same for one page: what locking it gives, without the PIN having been typed (noteLock.ts). */
export function notePageToken(id: number): string {
	const { pinHash } = readSettings();
	return pinHash ? createHash('sha256').update(`note:${id}:${pinHash}`).digest('hex') : '';
}

/** The value stored in the login cookie — never the PIN itself. */
export function sessionToken(): string {
	const { pinHash } = readSettings();
	return pinHash ? createHash('sha256').update(`session:${pinHash}`).digest('hex') : '';
}

/** Kept for the diagnostics page, which reports where things live. */
export const settingsPath = `${dataDir} (settings table in library.db)`;

/* ----------------------------------------------------------------- first run */

/**
 * Whether to show the welcome screen.
 *
 * A library that already has things in it, or a key already saved, was plainly
 * set up before this screen existed — so it's marked done rather than asking
 * someone to introduce themselves to an app they've used for months.
 */
export function setupNeeded(): boolean {
	const current = readSettings();
	if (current.setupDone) return false;

	const existing = db.prepare('SELECT COUNT(*) AS n FROM entries').get() as { n: number };

	if (current.tmdbApiKey || existing.n > 0) {
		updateSettings({ setupDone: '1' });
		return false;
	}

	return true;
}

export const markSetupDone = () => updateSettings({ setupDone: '1' });
