import { json } from '@sveltejs/kit';
import { findSong, songDir } from '$lib/server/profileSongs';
import { onThisComputer } from '$lib/server/profile';
import { inDesktopApp } from '$lib/server/youtube';
import type { RequestHandler } from './$types';

type PlayerStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'paused';
const playerState: { status: PlayerStatus; videoId: string; cached: boolean; at: number; length: number } = { status: 'idle', videoId: '', cached: false, at: 0, length: 0 };

function isCachedOnDisk(id?: string): boolean {
	return Boolean(id && findSong(id));
}

const g = globalThis as { __catalogProfileMusicListener?: boolean };
if (!g.__catalogProfileMusicListener && typeof process.on === 'function') {
	g.__catalogProfileMusicListener = true;
	process.on('message', (msg: unknown) => {
		const m = msg as { type?: string; status?: PlayerStatus; videoId?: string; cached?: boolean; at?: number; length?: number } | null;
		if (m?.type === 'profile-music-state') {
			if (m.status) playerState.status = m.status;
			if (typeof m.videoId === 'string' && m.videoId !== playerState.videoId) {
				playerState.at = 0;
				playerState.length = 0;
			}
			if (typeof m.videoId === 'string') playerState.videoId = m.videoId;
			if (typeof m.at === 'number' && Number.isFinite(m.at)) playerState.at = m.at;
			if (typeof m.length === 'number' && Number.isFinite(m.length)) playerState.length = m.length;
			if (typeof m.cached === 'boolean') playerState.cached = m.cached;
		}
	});
}

/**
 * The desktop app's hidden player is heard at the computer, so only its own pages may use it. A phone
 * waits for the kept file and plays that itself (src/lib/songPlayer.svelte.ts).
 */
const mayUse = (event: Parameters<typeof onThisComputer>[0]) => inDesktopApp() && onThisComputer(event);
const NOT_HERE = { ok: false, desktop: false };

/** What the hidden player is doing, and whether `videoId` is kept already. */
export const GET: RequestHandler = async (event) => {
	if (!mayUse(event)) return json(NOT_HERE);
	return json({ desktop: true, ...playerState, cached: isCachedOnDisk(event.url.searchParams.get('videoId') || playerState.videoId) });
};

/** Works the hidden player: a whole song that isn't kept yet. */
export const POST: RequestHandler = async (event) => {
	const body = (await event.request.json().catch(() => null)) as {
		action?: 'play' | 'pause' | 'stop' | 'restart' | 'volume' | 'seek';
		videoId?: string;
		volume?: number;
		/** Where the song starts, in seconds (its owner picked a part of the video). */
		start?: number;
		/** Seek: 0–1 through the song. */
		at?: number;
	} | null;
	if (!body?.action) return json({ ok: false }, { status: 400 });
	const vid = typeof body.videoId === 'string' && /^[\w-]{6,20}$/.test(body.videoId) ? body.videoId : undefined;
	if (!mayUse(event)) return json(NOT_HERE);
	// (Said here at once, so a look right after never gets the state from before.)
	if (body.action === 'play' && vid) {
		playerState.status = 'loading';
		playerState.videoId = vid;
		playerState.at = playerState.length = 0;
	} else if (body.action === 'stop') {
		playerState.status = 'idle';
		playerState.videoId = '';
	} else if (body.action === 'pause') {
		playerState.status = 'paused';
	}
	process.send?.({
		type: 'profile-music',
		action: body.action,
		cacheDir: songDir(),
		...(vid ? { videoId: vid } : {}),
		...(typeof body.volume === 'number' && Number.isFinite(body.volume)
			? { volume: Math.max(0, Math.min(100, Math.round(body.volume))) }
			: {}),
		...(typeof body.at === 'number' && Number.isFinite(body.at) ? { at: Math.min(1, Math.max(0, body.at)) } : {}),
		...(typeof body.start === 'number' && Number.isFinite(body.start) && body.start > 0 ? { start: Math.min(600, Math.round(body.start)) } : {})
	});
	return json({ ok: true, desktop: true, ...playerState, cached: isCachedOnDisk(vid ?? playerState.videoId) });
};
