import { fail } from '@sveltejs/kit';
import { listCategories, listProfiles } from '$lib/server/db/queries';
import { missingCount } from '$lib/server/backfill';
import { mayBackUp, openAllNotes } from '$lib/server/noteLock';
import { pinWait, tryPin } from '$lib/server/pinTries';
import { desktopAvailable } from '$lib/server/pdf';
import { dbPath, dataDir } from '$lib/server/db';
import { updateSettings } from '$lib/server/settings';
import { LIMITS, SHARES, storageReportAsync, keepWithinLimit, tellAppItsShare, tidyVideos, clearKept, type StorageReport } from '$lib/server/storage';
import { DOWNLOAD_LIMITS_GB, downloadsAheadLimitGb } from '$lib/server/episodeDownloads';
import { currentProfile, MAIN_PROFILE, onThisComputer } from '$lib/server/profile';
import { applyFriendSongsSetting, friendSongsKept, songsKeptSize } from '$lib/server/profileSongs';
import type { RequestEvent } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';

/** Settings → Library: the library itself (export, sharing, its files) and the space kept beside it (Storage.svelte). */
const canMoveData = (event: RequestEvent) => process.env.CATALOG_MOVE_DATA === '1' &&
	Boolean(process.connected && process.send) && onThisComputer(event);

let cachedReport: { at: number; value: StorageReport } | null = null;
let inflightReport: Promise<StorageReport> | null = null;
function fastStorageReportAsync(): Promise<StorageReport> {
	if (cachedReport && Date.now() - cachedReport.at < 5 * 60_000) return Promise.resolve(cachedReport.value);
	if (!inflightReport) {
		inflightReport = storageReportAsync()
			.then((value) => {
				cachedReport = { at: Date.now(), value };
				return value;
			})
			.finally(() => {
				inflightReport = null;
			});
	}
	return inflightReport;
}

export const load: PageServerLoad = async (event) => ({
	// The export picker offers the same categories the library has.
	categories: listCategories(),
	// Only the desktop app can render a PDF; a browser gets the print page.
	canMakePdf: desktopAvailable(),
	/** Someone else's own list has no ratings or reviews to share (libraryTable.ts). */
	keepsRatings: currentProfile() === MAIN_PROFILE,
	// A full backup (with every note) is the owner's list only.
	canBackup: currentProfile() === MAIN_PROFILE,
	// How many titles are still missing a runtime, synopsis or scores.
	missing: missingCount(),
	dbPath,
	dataDir,
	canMoveData: canMoveData(event),
	// Only where Catalog runs, as its owner (api/restore says no to anyone else).
	canRestore: onThisComputer(event) && currentProfile() === MAIN_PROFILE,
	// Moving one profile to a Catalog of its own: the owner on this computer may pick any profile;
	// anyone else saves only their own. Bringing one in is for the owner on this computer.
	transfer: {
		me: currentProfile(),
		canPickAny: onThisComputer(event) && currentProfile() === MAIN_PROFILE,
		canImport: onThisComputer(event) && currentProfile() === MAIN_PROFILE,
		profiles: (onThisComputer(event) && currentProfile() === MAIN_PROFILE ? listProfiles() : listProfiles().filter((one) => one.id === currentProfile())).map(({ id, name }) => ({ id, name }))
	},
	// Locked pages are in a full backup, so it asks for the PIN when this device hasn't opened them.
	backupNeedsPin: !mayBackUp(event.cookies),

	// Storage: streamed async so Settings → Library opens immediately without blocking on disk walks.
	report: fastStorageReportAsync(),
	limits: LIMITS.map((l) => ({ ...l })),
	shares: { ...SHARES },
	downloadLimits: [...DOWNLOAD_LIMITS_GB],
	downloadLimitGb: downloadsAheadLimitGb(),
	// Profile theme songs kept on this computer, and whether friends' are.
	songs: { ...songsKeptSize(), friends: friendSongsKept() }
});

/** Storage's switches are for the owner's library (a family profile can't change what's kept on this computer). */
const storageDenied = () => (currentProfile() !== MAIN_PROFILE ? fail(403, { error: 'Only the owner profile can change this.' }) : null);

/** The full backup's PIN, then Storage's forms. */
export const actions: Actions = {
	backup: async (event) => {
		if (currentProfile() !== MAIN_PROFILE) return fail(403, { pinError: 'A full backup is only on the owner profile.' });
		const pin = String((await event.request.formData()).get('pin') ?? '').trim();
		if (!tryPin(pin, event)) return fail(400, { pinError: pinWait(event) ? 'Too many wrong PINs.' : "That PIN isn't right." });
		openAllNotes(event.cookies);
		return { opened: true };
	},

	moveData: async (event) => {
		if (!canMoveData(event)) return fail(403, { error: 'Open Catalog on the Windows computer to move its files.' });
		process.send?.({ type: 'choose-data-folder' });
		return { choosingData: true };
	},

	limit: async ({ request }) => {
		const denied = storageDenied();
		if (denied) return denied;
		const mb = Number((await request.formData()).get('mb'));
		if (!LIMITS.some((l) => l.mb === mb)) return fail(400, { error: 'Pick one of the sizes.' });
		updateSettings({ storageLimitMb: String(mb) });
		tellAppItsShare();
		keepWithinLimit();
		cachedReport = null;
		return { saved: true };
	},

	downloads: async ({ request }) => {
		const denied = storageDenied();
		if (denied) return denied;
		const gb = Number((await request.formData()).get('gb'));
		if (!(DOWNLOAD_LIMITS_GB as readonly number[]).includes(gb)) return fail(400, { error: 'Pick one of the sizes.' });
		updateSettings({ downloadsAheadGb: String(gb) });
		await tidyVideos();
		cachedReport = null;
		return { saved: true };
	},

	friendSongs: async ({ request }) => {
		const denied = storageDenied();
		if (denied) return denied;
		const on = (await request.formData()).get('on') === '1';
		updateSettings({ friendSongsAhead: on ? '1' : '0' });
		applyFriendSongsSetting();
		return { saved: true };
	},

	clear: async () => {
		const denied = storageDenied();
		if (denied) return denied;
		clearKept();
		cachedReport = null;
		return { cleared: true };
	}
};
