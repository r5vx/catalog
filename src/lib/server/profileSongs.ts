import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '$lib/server/db';
import { readSettings } from '$lib/server/settings';
import { inDesktopApp } from '$lib/server/youtube';
import { cloud, myAccount, onlineConnected } from '$lib/server/online';

/**
 * Profile theme songs kept on this computer: `<dataDir>/profile-songs/<videoId>.webm|.m4a`,
 * saved by the desktop app's hidden profile-song window (electron/profileMusic.cjs) and played
 * from here by /api/profile-song/cache/[id].
 *
 * `owners.json` beside them says whose song each one is (friend id → video id, "me" for the
 * owner's own), so a song is deleted as soon as nobody uses it (owner, 2026-12-09: "if their
 * song changes it just deletes the download").
 */

export const VALID_SONG_ID = /^[\w-]{6,20}$/;

export function songDir(): string {
	const dir = join(dataDir, 'profile-songs');
	mkdirSync(dir, { recursive: true });
	return dir;
}

export function findSong(id: string): { path: string; mime: string; size: number } | null {
	if (!VALID_SONG_ID.test(id)) return null;
	const dir = songDir();
	for (const [ext, mime] of [['webm', 'audio/webm'], ['m4a', 'audio/mp4']] as const) {
		const p = join(dir, `${id}.${ext}`);
		if (existsSync(p)) {
			const size = statSync(p).size;
			if (size > 50_000) return { path: p, mime, size };
		}
	}
	return null;
}

export function deleteSong(id: string) {
	if (!VALID_SONG_ID.test(id)) return;
	const dir = songDir();
	for (const ext of ['webm', 'm4a', 'webm.tmp', 'm4a.tmp']) {
		try { unlinkSync(join(dir, `${id}.${ext}`)); } catch {}
	}
}

/** A message to the desktop app's hidden profile-song window. Nothing happens outside the app. */
export function tellSongWindow(message: { action: string; videoId?: string; videoIds?: string[]; volume?: number }): boolean {
	if (!inDesktopApp()) return false;
	process.send?.({ type: 'profile-music', cacheDir: songDir(), ...message });
	return true;
}

type Owners = Record<string, string>;

function ownersFile() {
	return join(songDir(), 'owners.json');
}
function readOwners(): Owners {
	try {
		const raw = JSON.parse(readFileSync(ownersFile(), 'utf8'));
		return raw && typeof raw === 'object' ? (raw as Owners) : {};
	} catch {
		return {};
	}
}

/**
 * Who uses which song now: every friend's (the whole list, from the Friends page) and the owner's
 * own. Songs nobody uses any more are deleted; the missing ones are handed to the desktop app to
 * fetch while Catalog is quiet. Answers how many are kept and how many are on their way.
 */
export function updateSongOwners(friends: { owner: string; videoId: string }[], mine: string | null): { kept: number; fetching: number; deleted: number } {
	const before = readOwners();
	const next: Owners = {};
	// Turned off in Settings → Storage: none of the friends' songs are kept (owner, 2026-12-10).
	if (!friendSongsKept()) friends = [];
	for (const f of friends) {
		if (typeof f.owner === 'string' && f.owner && !f.owner.startsWith('me') && VALID_SONG_ID.test(f.videoId)) next[f.owner.slice(0, 64)] = f.videoId;
	}
	if (mine && VALID_SONG_ID.test(mine)) next.me = mine;
	else if (mine === null && before.me) next.me = before.me; // not said: kept as it was
	// The songs this computer's own accounts use (setMySong) are only changed there.
	for (const [k, v] of Object.entries(before)) if (k.startsWith('me:')) next[k] = v;
	return keepOnly(next);
}

/** Whether friends' songs are kept on this computer (Settings → Storage; on unless turned off). */
export function friendSongsKept(): boolean {
	return readSettings().friendSongsAhead !== '0';
}

/** The setting changed: off deletes the friends' songs now (your own stay); on fetches them at the next check. */
export function applyFriendSongsSetting(): void {
	if (friendSongsKept()) return;
	const mine: Owners = {};
	for (const [k, v] of Object.entries(readOwners())) if (k.startsWith('me')) mine[k] = v;
	keepOnly(mine);
}

/** Whether a song is one of this computer's own accounts' songs. */
export function isMySong(videoId: string): boolean {
	return Object.entries(readOwners()).some(([k, v]) => k.startsWith('me') && v === videoId);
}

/** The kept songs: how many and how much space. */
export function songsKeptSize(): { count: number; bytes: number } {
	let count = 0;
	let bytes = 0;
	try {
		for (const f of readdirSync(songDir())) {
			if (!/\.(webm|m4a)$/.test(f)) continue;
			try { bytes += statSync(join(songDir(), f)).size; count++; } catch {}
		}
	} catch {}
	return { count, bytes };
}

/**
 * The owner's own song, told by this computer's pages (the live meeting point doesn't send it
 * back yet, so the startup check alone never knew it: 2026-12-09, owners.json stayed empty and
 * the owner's song was never kept). `videoId` '' means they have no song now.
 */
export function setMySong(account: string, videoId: string): { kept: number; fetching: number; deleted: number } {
	const owners = readOwners();
	const key = `me:${account.replace(/[^\w-]/g, '').slice(0, 64) || 'local'}`;
	if (videoId && VALID_SONG_ID.test(videoId)) owners[key] = videoId;
	else delete owners[key];
	const result = keepOnly(owners);
	// Wanted soonest: to the front of the queue.
	if (videoId && VALID_SONG_ID.test(videoId) && !findSong(videoId)) tellSongWindow({ action: 'cache', videoId });
	return result;
}

/** Saves who uses what, deletes the songs nobody uses and hands the missing ones over. */
function keepOnly(next: Owners): { kept: number; fetching: number; deleted: number } {
	try { writeFileSync(ownersFile(), JSON.stringify(next)); } catch {}

	const used = new Set(Object.values(next));
	let deleted = 0;
	try {
		for (const f of readdirSync(songDir())) {
			const m = /^([\w-]{6,20})\.(webm|m4a)(\.tmp)?$/.exec(f);
			if (!m || used.has(m[1])) continue;
			try { unlinkSync(join(songDir(), f)); deleted++; } catch {}
		}
	} catch {}
	const missing = [...used].filter((id) => !findSong(id));
	// The owner's own first, then friends in the list's order.
	const mineNow = new Set(Object.entries(next).filter(([k]) => k.startsWith('me')).map(([, v]) => v));
	missing.sort((a, b) => (mineNow.has(b) ? 1 : 0) - (mineNow.has(a) ? 1 : 0));
	if (missing.length) tellSongWindow({ action: 'prefetch', videoIds: missing });
	return { kept: used.size - missing.length, fetching: missing.length, deleted };
}

type SongOf = { id?: string; nameStyle?: { profileSong?: { youtubeId?: string } } | null };

/**
 * Without the Friends page being opened (owner, 2026-12-09: "when the user opens catalog and is
 * like idle it can download the songs in the background"): a minute and a half after Catalog
 * opens, then every 30 minutes, every friend's song (and the owner's own) is asked for here and
 * handed over as above. The desktop app fetches them only while nothing else in Catalog makes sound.
 */
export async function fetchSongsAheadNow(): Promise<void> {
	if (!inDesktopApp() || !onlineConnected()) return;
	const answer = await cloud<{ friends?: SongOf[] }>('/v1/friends', { profile: 0 });
	if (!answer.ok || !answer.data) return;
	const songs = (answer.data.friends ?? [])
		.map((f) => ({ owner: String(f.id ?? ''), videoId: f.nameStyle?.profileSong?.youtubeId ?? '' }))
		.filter((s) => s.owner && s.videoId);
	// The owner's own: only when the meeting point has it (an older one strips it, which isn't "no song").
	let mine: string | null = null;
	const me = await myAccount(0).catch(() => null);
	if (me) {
		const own = await cloud<SongOf>(`/v1/people/${me.id}/profile`, { profile: 0 });
		const id = own.ok ? own.data?.nameStyle?.profileSong?.youtubeId : undefined;
		if (id && VALID_SONG_ID.test(id)) mine = id;
	}
	const result = updateSongOwners(songs, mine);
	if (result.fetching || result.deleted) console.log(`[profile-song] ${result.kept} kept, ${result.fetching} to fetch, ${result.deleted} deleted`);
}

export function scheduleSongsAhead(): void {
	setTimeout(() => void fetchSongsAheadNow().catch(() => {}), 90_000).unref?.();
	setInterval(() => void fetchSongsAheadNow().catch(() => {}), 30 * 60_000).unref?.();
}
