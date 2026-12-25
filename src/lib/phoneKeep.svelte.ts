/**
 * Downloads kept on this phone, to play with no connection (the phone app, opened from the
 * Home Screen on the secure Tailscale address: Settings → TV and phones). The files are written by
 * phoneKeep.worker.ts; static/offline.html lists and plays them when Catalog can't be reached,
 * and keeps where each was left (`catalog:keptPlaces`), which `sendKeptPlaces` hands back to
 * Catalog once it can.
 *
 * Needs the secure address: a phone's browser keeps no files for a plain http:// page.
 */
export type KeptMeta = {
	id: number;
	kind: 'film' | 'episode' | 'replay';
	title: string;
	year: string;
	tmdbId?: number;
	season: number;
	episode: number;
	episodeName: string | null;
	poster: string | null;
	bytes: number;
	duration: number;
	place: number;
	hasSubtitles: boolean;
	name: string;
};

/** One thing whole on this phone. `key` is its .json's name: a download's id, or `manga-…` (`pages` is 0 for a video). */
export type KeptItem = { key: string; name: string; picture: string | null; pages: number };

/** Where each one is: kept (the downloads' ids, and everything), being kept (bytes so far), or a problem. */
export const kept = $state<{ ids: number[]; items: KeptItem[]; saving: Record<number, number>; problems: Record<number, string> }>({
	ids: [], items: [], saving: {}, problems: {}
});

const workers = new Map<number | string, Worker>();

/** Whether this phone can keep files for Catalog (a secure address, a browser that can). */
export function canKeep(): boolean {
	return typeof window !== 'undefined' && window.isSecureContext && typeof navigator.storage?.getDirectory === 'function' && typeof Worker !== 'undefined';
}

/** The phone app (the secure Tailscale address), where what's kept can be opened again: not the computer itself. */
export const onPhoneApp = (): boolean => canKeep() && location.protocol === 'https:';

async function folder(): Promise<FileSystemDirectoryHandle | null> {
	try {
		const root = await navigator.storage.getDirectory();
		return await root.getDirectoryHandle('kept', { create: true });
	} catch {
		return null;
	}
}

/**
 * The copy of a download kept whole on this phone (its video file), or null. Catalog's own player
 * plays from it when there is one, so a kept download uses no data and no computer for the video.
 */
export async function keptVideo(id: number): Promise<File | null> {
	if (!canKeep()) return null;
	const dir = await folder();
	if (!dir) return null;
	try {
		// (The .json is written last: with it there, the video is whole.)
		await dir.getFileHandle(`${id}.json`);
		return await (await dir.getFileHandle(`${id}.mp4`)).getFile();
	} catch {
		return null;
	}
}

/** What's whole on this phone, newest first. */
export async function refreshKept(): Promise<void> {
	if (!canKeep()) return;
	const dir = await folder();
	if (!dir) return;
	const items: (KeptItem & { at: number })[] = [];
	try {
		for await (const name of (dir as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }).keys()) {
			const key = name.match(/^(\d+|manga-.+)\.json$/)?.[1];
			if (!key) continue;
			const meta = await dir.getFileHandle(name).then((file) => file.getFile()).then((file) => file.text()).then(JSON.parse).catch(() => null);
			if (meta) items.push({ key, name: meta.name ?? meta.title, picture: meta.poster ?? meta.cover ?? null, pages: meta.files?.length ?? 0, at: meta.keptAt ?? 0 });
		}
	} catch {}
	kept.items = items.sort((a, b) => b.at - a.at);
	kept.ids = items.filter((item) => /^\d+$/.test(item.key)).map((item) => Number(item.key));
}

/**
 * Keeps a manga chapter on this phone; false when a page couldn't be fetched or there's no room.
 * `key` is the title and the chapter's own number: its end is used, since a long title left no
 * room for the number and each chapter took the last one's place.
 */
export async function keepMangaChapter(chapter: {
	key: string;
	title: string;
	label: string;
	cover?: string;
	/** Catalog's own addresses for them. */
	pages: string[];
	onProgress?: (done: number) => void;
}): Promise<boolean> {
	if (!canKeep() || !chapter.pages.length) return false;
	navigator.storage.persist?.().catch(() => {});
	const meta = { title: chapter.title, name: `${chapter.title} — ${chapter.label}` };
	const message = { action: 'keep-manga', meta, pages: chapter.pages, cover: chapter.cover };
	return run(`manga-${chapter.key.replace(/[^a-z0-9_-]+/gi, '_').slice(-64)}`, message, chapter.onProgress)
		.then(() => true, () => false);
}

function run(id: number | string, message: Record<string, unknown>, onProgress?: (done: number) => void): Promise<void> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL('./phoneKeep.worker.ts', import.meta.url), { type: 'module' });
		workers.set(id, worker);
		worker.onmessage = (event) => {
			const data = event.data;
			if (typeof data.progress === 'number') onProgress?.(data.progress);
			else {
				worker.terminate();
				workers.delete(id);
				if (data.done) resolve();
				else reject(new Error(data.error ?? "Couldn't keep it on this phone"));
			}
		};
		worker.onerror = () => {
			worker.terminate();
			workers.delete(id);
			reject(new Error("This phone couldn't save it"));
		};
		worker.postMessage({ ...message, id });
	});
}

/** Saves a download onto this phone (carrying on if it was cut short before). */
export async function keepOnPhone(meta: KeptMeta): Promise<boolean> {
	if (!canKeep() || workers.has(meta.id)) return false;
	// Asked to be kept for good, so the phone doesn't clear it to make room.
	navigator.storage.persist?.().catch(() => {});
	delete kept.problems[meta.id];
	kept.saving[meta.id] = 0;
	try {
		await run(meta.id, { action: 'keep', meta }, (bytes) => (kept.saving[meta.id] = bytes));
		delete kept.saving[meta.id];
		await refreshKept();
		return true;
	} catch (e) {
		delete kept.saving[meta.id];
		kept.problems[meta.id] = e instanceof Error ? e.message : "Couldn't keep it on this phone";
		return false;
	}
}

export function stopKeeping(id: number | string): void {
	workers.get(id)?.postMessage({ action: 'stop' });
}

export async function removeFromPhone(id: number | string): Promise<void> {
	stopKeeping(id);
	await run(id, { action: 'remove' }).catch(() => {});
	await refreshKept();
}

type KeptPlace = { place: number; duration: number; at: number };

/**
 * Places from watching with no connection, handed to Catalog: the title's (Continue Watching), unless it was watched on
 * another screen since, and the download's own. Each goes once it's been taken.
 */
export async function sendKeptPlaces(): Promise<void> {
	let places: Record<string, KeptPlace> = {};
	try {
		places = JSON.parse(localStorage.getItem('catalog:keptPlaces') ?? '{}');
	} catch {
		return;
	}
	const dir = Object.keys(places).length ? await folder() : null;
	const post = (path: string, body: object) =>
		fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
	for (const [id, { place, duration, at }] of Object.entries(places)) {
		let meta: KeptMeta | null = null;
		try {
			meta = dir ? JSON.parse(await (await (await dir.getFileHandle(`${id}.json`)).getFile()).text()) : null;
		} catch {}
		let old = false;
		if (meta) {
			const type = meta.kind === 'episode' ? 'tv' : meta.kind === 'replay' ? 'replay' : 'movie';
			const { title, year, tmdbId, season, episode } = meta;
			const taken = await post('/api/watch/progress', { title, type, year, tmdbId, season, episode, currentTime: place, duration, at });
			if (!taken?.ok) continue;
			old = (await taken.json().catch(() => null))?.newer === true;
		}
		const answer = old ? null : await post(`/api/downloads/${id}`, { place, duration });
		if (!old && !answer?.ok && answer?.status !== 404) continue;
		delete places[id];
	}
	try {
		localStorage.setItem('catalog:keptPlaces', JSON.stringify(places));
	} catch {}
}
