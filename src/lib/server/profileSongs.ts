import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '$lib/server/db';
import { readSettings } from '$lib/server/settings';
import { inDesktopApp } from '$lib/server/youtube';
import { listProfiles } from '$lib/server/db/queries';
import { cloud, myAccount, onlineConnected, syncProfiles, whileInUse } from '$lib/server/online';

/**
 * Profile theme songs kept on this computer: `<dataDir>/profile-songs/<videoId>.webm|.m4a`,
 * saved by the desktop app's hidden profile-song window (electron/profileMusic.cjs) and played
 * from here by /api/profile-song/cache/[id].
 *
 * `owners.json` beside them says who needs which: for everyone on this computer their own song and
 * their friends' (`{ "0": { "me": video, "<friend's id>": video } }`). A song nobody needs any more is
 * deleted (owner, 2026-12-09: "if their song changes it just deletes the download"), but only after
 * everyone's friends were asked for afresh (checkSongs): one page's list never decides for the whole house.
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

/** A message to the desktop app's hidden profile-song window. Nothing happens outside the app. */
export function tellSongWindow(message: { action: string; videoId?: string; videoIds?: string[]; volume?: number }): boolean {
	if (!inDesktopApp()) return false;
	process.send?.({ type: 'profile-music', cacheDir: songDir(), ...message });
	return true;
}

/** Who needs which song: profile → "me" or a friend's id → video. */
type Users = Record<string, Record<string, string>>;

const usersFile = () => join(songDir(), 'owners.json');
function readUsers(): Users {
	try {
		// (Until 4.19 it was one flat list, friend → video: those lines are left out.)
		return Object.fromEntries(Object.entries(JSON.parse(readFileSync(usersFile(), 'utf8')) as Users).filter(([, songs]) => songs && typeof songs === 'object'));
	} catch {
		return {};
	}
}

/** Everyone's own songs, then, unless they're turned off, the friends'. */
function wanted(users = readUsers()): string[] {
	const all = Object.values(users);
	const own = all.flatMap((songs) => songs.me ?? []);
	return [...new Set(friendSongsKept() ? [...own, ...all.flatMap((songs) => Object.values(songs))] : own)];
}

type SongOf = { id?: string; nameStyle?: { profileSong?: { youtubeId?: string } } | null };
const songOf = (one: SongOf) => {
	const video = one.nameStyle?.profileSong?.youtubeId ?? '';
	return VALID_SONG_ID.test(video) ? video : '';
};

/**
 * What one profile's friends (all of them) or their own profile say their songs are now. Missing ones
 * are fetched while Catalog is quiet, a new song of your own first. Nothing is deleted here.
 */
export function noteSongs(profile: number, { friends, mine }: { friends?: SongOf[]; mine?: SongOf }): void {
	const users = readUsers();
	const before = users[profile] ?? {};
	const me = mine ? songOf(mine) : before.me;
	const theirs = friends ? Object.fromEntries(friends.map((one) => [String(one.id ?? ''), songOf(one)]).filter(([id, video]) => id && video)) : before;
	const now = { ...theirs, me } as Record<string, string>;
	if (!me) delete now.me;
	if (JSON.stringify(now) !== JSON.stringify(before)) {
		users[profile] = now;
		saveUsers(users);
	}
	if (me && me !== before.me && !findSong(me)) tellSongWindow({ action: 'cache', videoId: me });
	const missing = wanted(users).filter((id) => !findSong(id));
	if (missing.length) tellSongWindow({ action: 'prefetch', videoIds: missing });
}

function saveUsers(users: Users): void {
	try {
		writeFileSync(usersFile(), JSON.stringify(users));
	} catch {}
}

function deleteUnused(): void {
	const used = new Set(wanted());
	for (const file of readdirSync(songDir())) {
		const song = /^([\w-]{6,20})\.(webm|m4a)(\.tmp)?$/.exec(file);
		if (!song || used.has(song[1])) continue;
		try {
			unlinkSync(join(songDir(), file));
		} catch {} // (being played: next time)
	}
}

/** Whether friends' songs are kept on this computer (Settings → Storage; on unless turned off). */
export function friendSongsKept(): boolean {
	return readSettings().friendSongsAhead !== '0';
}

/** The setting changed: off deletes the friends' songs now (your own stay); on fetches them at the next check. */
export function applyFriendSongsSetting(): void {
	if (!friendSongsKept()) deleteUnused();
}

/** Whether a song is one of this computer's own people's. */
export const isMySong = (videoId: string): boolean => Object.values(readUsers()).some((songs) => songs.me === videoId);

/**
 * Songs each profile just searched for (/api/profile-song), so an id from the search list can be
 * tried out and kept before it's saved as their song. In memory only, for a little while.
 */
const searchedSongs = new Map<number, Map<string, number>>();
const SEARCHED_KEEP_MS = 30 * 60_000;

export function noteSongSearch(profile: number, ids: string[]): void {
	const now = Date.now();
	const kept = searchedSongs.get(profile) ?? new Map<string, number>();
	for (const fake of [...kept]) if (now - fake[1] > SEARCHED_KEEP_MS) kept.delete(fake[0]);
	for (const id of ids) if (VALID_SONG_ID.test(id)) kept.set(id, now);
	while (kept.size > 200) kept.delete(kept.keys().next().value!);
	searchedSongs.set(profile, kept);
}

export function searchedSong(profile: number, videoId: string): boolean {
	const kept = searchedSongs.get(profile);
	const at = kept?.get(videoId);
	if (!at) return false;
	if (Date.now() - at > SEARCHED_KEEP_MS) {
		kept!.delete(videoId);
		return false;
	}
	return true;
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
 * Without the Friends page being opened (owner, 2026-12-09: "when the user opens catalog and is
 * like idle it can download the songs in the background"): a minute and a half after Catalog
 * opens, then every 30 minutes while it's in use, everyone's friends and their own profile are asked
 * for. Only when all of them answered do songs go that nobody needs.
 */
async function checkSongs(): Promise<void> {
	if (!inDesktopApp() || !onlineConnected()) return;
	let all = true;
	for (const profile of syncProfiles()) {
		const me = await myAccount(profile);
		const friends = await cloud<{ friends?: SongOf[] }>('/v1/friends', { profile });
		const own = me && (await cloud<SongOf>(`/v1/people/${me.id}/profile`, { profile }));
		if (friends.ok && own?.ok) noteSongs(profile, { friends: friends.data?.friends ?? [], mine: own.data ?? {} });
		else all = false;
	}
	if (!all) return;
	const users = readUsers();
	const here = new Set(listProfiles().map((one) => String(one.id)));
	for (const id of Object.keys(users)) if (!here.has(id)) delete users[id];
	saveUsers(users);
	deleteUnused();
}

export const scheduleSongsAhead = (): void => whileInUse(() => void checkSongs().catch(() => {}), 30 * 60_000, 90_000);
