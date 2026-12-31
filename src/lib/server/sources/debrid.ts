/**
 * Debrid services: Real-Debrid, TorBox, AllDebrid and Premiumize (owner, 2026-11-15: another
 * app was criticised on Reddit for having none). Someone with an account pastes its API key in
 * Settings → Services, and every film and episode gets two more copies, "<service> 1080p" and
 * "<service> 4K" (fid -10 and -11), listed first among the other sources (combinedEpisodes.ts
 * `unasked`).
 *
 * Picked, a copy is found like this:
 *   1. The title's IMDb id from TMDB.
 *   2. Torrentio (the torrent finder Stremio's add-on uses) lists the releases for it. Only the
 *      IMDb id is sent there; the debrid key never is.
 *   3. Releases that would play badly are left out, and the rest put in order (`ranked`).
 *      Measured in Catalog's Electron 38 on 2026-11-15 (scratchpad canplay test): MKV and MP4
 *      both play, H.264 and HEVC both play, AAC sound plays, but Dolby (AC3, E-AC3/DDP) and DTS
 *      sound play SILENT. So releases that say they have those are left out, AAC/Opus ones come
 *      first, and ones that don't say come after.
 *   4. The debrid service is asked which of those it already has (cached: ready at once).
 *      TorBox and Premiumize say for many at a time; Real-Debrid and AllDebrid only by adding
 *      the torrent and looking, so those are tried one by one (at most 5) and the ones that
 *      aren't ready are deleted again from the account.
 *   5. The first ready one's file (the episode's, in a season pack) becomes a direct link, which
 *      the player plays as a plain file (it isn't relayed: it's a normal web address).
 *
 * Found links are kept 3 hours, "nothing ready" 30 minutes. The key stays in `settings`, which
 * is never exported. Tests point everything at a pretend server: CATALOG_DEBRID_TEST_BASE and
 * CATALOG_TORRENTIO_BASE (scripts/dev/debridtest.mjs).
 */
import { createHash } from 'node:crypto';
import type { FileOption } from '../showbox';
import { readSettings } from '../settings';
import { tmdbGet } from '../metadata/tmdb';
import { imdbEpisodeOf } from '../episodeOrder';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { isImaxCopy } from '../../watch';
import { shortDate } from '../../dates';

export type DebridService = 'realdebrid' | 'torbox' | 'alldebrid' | 'premiumize';

/** Each service, and where its API key is found. */
export const DEBRID_SERVICES: { id: DebridService; name: string; keyPage: string }[] = [
	{ id: 'realdebrid', name: 'Real-Debrid', keyPage: 'https://real-debrid.com/apitoken' },
	{ id: 'torbox', name: 'TorBox', keyPage: 'https://torbox.app/settings' },
	{ id: 'alldebrid', name: 'AllDebrid', keyPage: 'https://alldebrid.com/apikeys/' },
	{ id: 'premiumize', name: 'Premiumize', keyPage: 'https://www.premiumize.me/account' }
];

const TEST_BASE = process.env.CATALOG_DEBRID_TEST_BASE ?? '';
const BASE: Record<DebridService, string> = {
	realdebrid: TEST_BASE ? `${TEST_BASE}/rd` : 'https://api.real-debrid.com/rest/1.0',
	torbox: TEST_BASE ? `${TEST_BASE}/tb` : 'https://api.torbox.app/v1/api',
	alldebrid: TEST_BASE ? `${TEST_BASE}/ad` : 'https://api.alldebrid.com',
	premiumize: TEST_BASE ? `${TEST_BASE}/pm` : 'https://www.premiumize.me/api'
};
const TORRENTIO = process.env.CATALOG_TORRENTIO_BASE || 'https://torrentio.strem.fun';
/** Only these sites' torrents (Torrentio's English and anime ones), and no cinema recordings. */
const TORRENTIO_OPTIONS =
	'providers=yts,eztv,rarbg,1337x,thepiratebay,kickasstorrents,torrentgalaxy,magnetdl,horriblesubs,nyaasi,tokyotosho,anidex|qualityfilter=480p,scr,cam,unknown';
/** AllDebrid wants every request to say which app it is. */
const AGENT = 'catalog';
const MINUTE = 60 * 1000;

export const serviceName = (id: string) => DEBRID_SERVICES.find((s) => s.id === id)?.name ?? 'Debrid';

/** The service and key saved in Settings → Services, or null when debrid is off. */
export function debridSetting(): { service: DebridService; key: string } | null {
	const s = readSettings();
	const service = DEBRID_SERVICES.find((one) => one.id === s.debridService)?.id;
	return service && s.debridKey ? { service, key: s.debridKey } : null;
}

/* ------------------------------------------------ copies */

type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number };
type Wanted = '1080p' | '2160p';

/** A debrid copy's share key: `debrid:<1080p|2160p>:<tv|movie>:<TMDB id>:<season>:<episode>`. */
export const debridShareKey = (what: What, quality: Wanted) => `debrid:${quality}:${what.type}:${what.id}:${what.season}:${what.episode}`;

export function parseDebridShareKey(shareKey: string): (What & { quality: Wanted }) | null {
	const m = shareKey.match(/^debrid:(1080p|2160p):(tv|movie):(\d+):(\d+):(\d+)$/);
	if (!m) return null;
	return { quality: m[1] as Wanted, type: m[2] as 'tv' | 'movie', id: Number(m[3]), season: Number(m[4]), episode: Number(m[5]) };
}

/** The two debrid copies of a film or episode, or none when debrid is off. */
export function debridCopies(what: What): FileOption[] {
	const on = debridSetting();
	if (!on) return [];
	const name = serviceName(on.service);
	return [
		{ fid: -10, quality: '1080p', name: `${name} 1080p`, size: '', source: name, shareKey: debridShareKey(what, '1080p') },
		{ fid: -11, quality: '2160p', name: `${name} 4K`, size: '', source: name, shareKey: debridShareKey(what, '2160p') }
	];
}

/* ------------------------------------------------ Torrentio's releases */

export type Release = {
	hash: string;
	/** The file in the torrent (its place in Torrentio's list, and its name), for season packs. */
	fileIdx: number | null;
	filename: string;
	/** The release's own name (first line of Torrentio's title). */
	name: string;
	quality: '2160p' | '1080p' | '720p' | '';
	gb: number;
	seeders: number;
	/**
	 * Torrentio flags other languages than English and Japanese (🇮🇳, 🇮🇹…, "Multi Audio"). A plain
	 * file's sound track can't be switched in the player, and a dual-audio file may start in the
	 * other language, so these come last (86 of Interstellar's 315 releases, 2026-11-15).
	 */
	otherLanguages: boolean;
};

type TorrentioStream = { name?: string; title?: string; infoHash?: string; fileIdx?: number; behaviorHints?: { filename?: string } };

/** Torrentio's "Torrentio\n4k HDR" and "...\n👤 272 💾 95.63 GB ⚙️ TorrentGalaxy" as a Release. */
export function releaseFrom(stream: TorrentioStream): Release | null {
	if (!stream.infoHash || !/^[a-f0-9]{40}$/i.test(stream.infoHash)) return null;
	const label = (stream.name ?? '').toLowerCase();
	const title = stream.title ?? '';
	const quality = /4k|2160p/.test(label) ? '2160p' : /1080p/.test(label) ? '1080p' : /720p/.test(label) ? '720p' : '';
	const size = title.match(/([\d.]+)\s*(GB|MB)/i);
	const gb = size ? Number(size[1]) / (size[2].toUpperCase() === 'MB' ? 1024 : 1) : 0;
	const seeders = Number(title.match(/👤\s*(\d+)/u)?.[1] ?? 0);
	const flags = title.match(/\p{Regional_Indicator}{2}/gu) ?? [];
	const otherLanguages = flags.some((flag) => flag !== '🇬🇧' && flag !== '🇺🇸' && flag !== '🇯🇵') || /(dual|multi) audio/i.test(title);
	return {
		otherLanguages,
		hash: stream.infoHash.toLowerCase(),
		fileIdx: Number.isInteger(stream.fileIdx) ? (stream.fileIdx as number) : null,
		filename: stream.behaviorHints?.filename ?? '',
		name: title.split('\n')[0].trim(),
		quality,
		gb,
		seeders
	};
}

/** Sound Catalog can't play (it plays silent): Dolby Digital (Plus), TrueHD/Atmos, DTS. */
const SILENT_SOUND = /(^|[^a-z])(ddp?\+?(\s?[257]\.[01])?|dd\+|e-?ac-?3|ac-?3|dts(-?hd)?|truehd|atmos|lpcm|pcm)([^a-z]|$)/i;
/** Sound it plays: AAC, Opus, FLAC, MP3 ("6CH"/"2CH" is how PSA and RMTeam write their AAC). */
const GOOD_SOUND = /(^|[^a-z])(aac(\d\.\d)?|opus|flac|mp3|\d+ch)([^a-z]|$)/i;
/** Dolby Vision without an HDR10 picture underneath shows wrong colors outside a Dolby TV. */
const DV_ONLY = (name: string) => /(^|[^a-z])(dv|dovi|dolby.?vision)([^a-z]|$)/i.test(name) && !/hdr/i.test(name);
const NOT_A_FILM = /(^|[^a-z])(remux|3d|sample|trailer|iso|bdmv|complete\.bluray)([^a-z]|$)/i;
const H264 = /(^|[^a-z])(x\.?264|h\.?264|avc)([^a-z]|$)/i;
const AV1 = /(^|[^a-z])av1([^a-z]|$)/i;
const YTS = /yts|yify/i;

/**
 * The releases worth trying for the quality wanted, best first: never silent sound, never a
 * REMUX or a file too big to stream (a film over 15 GB at 1080p or 40 GB in 4K, an episode over
 * 4 GB or 12 GB), never Dolby Vision only; releases with other languages last; then AAC/Opus
 * first, H.264 before HEVC before AV1, then the most seeders.
 */
export function ranked<T extends Release>(releases: T[], wanted: Wanted, kind: 'tv' | 'movie', unlabelled = false): T[] {
	const most = kind === 'movie' ? (wanted === '2160p' ? 40 : 15) : wanted === '2160p' ? 12 : 4;
	// (`unlabelled`: a Stremio addon's streams that don't say their quality may fill the 1080p copy, last.)
	const fits = (r: Release) =>
		wanted === '2160p' ? r.quality === '2160p' : r.quality === '1080p' || r.quality === '720p' || (unlabelled && r.quality === '');
	const text = (r: Release) => `${r.name} ${r.filename}`;
	const usable = releases.filter((r) => fits(r) && !SILENT_SOUND.test(text(r)) && !NOT_A_FILM.test(text(r)) && !DV_ONLY(text(r)) && (!r.gb || r.gb <= most));
	const score = (r: Release) => {
		const t = text(r);
		return (
			(kind === 'movie' && isImaxCopy({ name: t, quality: r.quality }) ? 150 : 0) +
			(GOOD_SOUND.test(t) || YTS.test(t) ? 100 : 0) +
			(r.quality === wanted ? 50 : r.quality === '' ? -50 : 0) +
			(H264.test(t) ? 20 : AV1.test(t) ? 0 : 10)
		);
	};
	// (Other languages come after every English release, whatever the other bonuses say.)
	return usable.sort((a, b) => Number(a.otherLanguages) - Number(b.otherLanguages) || score(b) - score(a) || b.seeders - a.seeders);
}

async function imdbIdOf(what: What): Promise<string | null> {
	const ids = await tmdbGet<{ imdb_id?: string | null }>(`/${what.type === 'tv' ? 'tv' : 'movie'}/${what.id}/external_ids`);
	return ids?.imdb_id && /^tt\d+$/.test(ids.imdb_id) ? ids.imdb_id : null;
}

const torrentioRequests = new Map<string, Promise<Release[] | null>>();

/** Torrentio's releases for a film or episode (null: it couldn't be asked). */
export async function torrentioReleases(what: What): Promise<Release[] | null> {
	const imdb = await imdbIdOf(what);
	if (!imdb) return null;
	const slot = what.type === 'tv' ? imdbEpisodeOf(what) : null;
	const path = slot ? `series/${imdb}:${slot.season}:${slot.episode}` : `movie/${imdb}`;
	const url = `${TORRENTIO}/${TORRENTIO_OPTIONS}/stream/${path}.json`;
	const under = torrentioRequests.get(url);
	if (under) return under;
	const result = (async () => {
		try {
			const response = await fetch(url, {
				headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
				signal: AbortSignal.timeout(15_000)
			});
			if (!response.ok) return null;
			const answer = (await response.json()) as { streams?: TorrentioStream[] };
			return (answer.streams ?? []).map(releaseFrom).filter((r): r is Release => r !== null);
		} catch {
			return null;
		}
	})().finally(() => torrentioRequests.delete(url));
	torrentioRequests.set(url, result);
	return result;
}

/* ------------------------------------------------ the services */

const magnet = (hash: string) => `magnet:?xt=urn:btih:${hash}`;
const VIDEO = /\.(mkv|mp4|m4v|webm|avi)$/i;
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The file to play among a torrent's: the one Torrentio named, else its place, else the largest video. */
function pickFileOf<T>(files: T[], release: Release, name: (f: T) => string, size: (f: T) => number, index?: (f: T, i: number) => boolean): T | null {
	const videos = files.filter((f) => VIDEO.test(name(f)));
	if (!videos.length) return null;
	const wantedName = baseName(release.filename).toLowerCase();
	const byName = wantedName ? videos.find((f) => baseName(name(f)).toLowerCase() === wantedName) : undefined;
	if (byName) return byName;
	if (release.fileIdx !== null && index) {
		const byPlace = files.find((f, i) => index(f, i));
		if (byPlace && VIDEO.test(name(byPlace))) return byPlace;
	}
	return [...videos].sort((a, b) => size(b) - size(a))[0];
}

class DebridProblem extends Error {
	/** The service's own error code, when it gave one (Real-Debrid's number, TorBox's name). */
	code?: number | string;
	constructor(message: string, code?: number | string) {
		super(message);
		this.code = code;
	}
}

/** Whose account a key is and how long it's paid: "Ann · paid until Jan 4, 2027". */
const paidUntil = (who: string | undefined, until?: string | number) => [who, until ? `paid until ${shortDate(until)}` : 'paid'].filter(Boolean).join(' · ');

async function ask<T>(url: string, init: RequestInit & { timeout?: number } = {}): Promise<T> {
	const response = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeout ?? 15_000) });
	const text = await response.text();
	let body: unknown = null;
	try {
		body = text ? JSON.parse(text) : null;
	} catch {}
	if (response.status === 401 || response.status === 403) throw new DebridProblem('The debrid key was refused (check it in Settings → Services, and that the account is paid up)');
	if (!response.ok && response.status !== 202) {
		const said = (body as { error?: string | { code?: string; message?: string }; error_code?: number; detail?: string; message?: string } | null) ?? null;
		const errorText = typeof said?.error === 'string' ? said.error : '';
		const errorObject = typeof said?.error === 'object' ? said.error : null;
		// (TorBox says the error as a code in `error` and its readable text in `detail`; Real-Debrid's `error` is the readable text.)
		const code = said?.error_code ?? errorObject?.code ?? (/^[A-Z][A-Z0-9_]+$/.test(errorText) ? errorText : undefined);
		const message = said?.detail || (/^[A-Z][A-Z0-9_]+$/.test(errorText) ? '' : errorText) || errorObject?.message || errorText || said?.message || `The debrid service answered ${response.status}`;
		throw new DebridProblem(message, code);
	}
	return body as T;
}

const form = (values: Record<string, string>) => new URLSearchParams(values);
/** A multipart form, for the services whose create endpoint only reads multipart/form-data (TorBox). */
const multipart = (values: Record<string, string>) => {
	const body = new FormData();
	for (const [key, value] of Object.entries(values)) body.append(key, value);
	return body;
};

/**
 * Each service: is it ready (cached)? and the file's link. `tryOne` adds and looks; `cachedOf`
 * (where the service can say) answers for many hashes at once without adding anything.
 */
type Service = {
	cachedOf?: (hashes: string[]) => Promise<Set<string>>;
	link: (release: Release) => Promise<string | null>;
	check: () => Promise<string>;
};

type RdFile = { id: number; path: string; bytes: number; selected: number };
type RdInfo = { id: string; status: string; progress?: number; seeders?: number; files?: RdFile[]; links?: string[] };

/** The file chosen from a torrent's list (the same choice for every service's file list). */
const rdChosenFile = (info: RdInfo, release: Release) =>
	pickFileOf(info.files ?? [], release, (f) => f.path, (f) => f.bytes, (f) => f.id === (release.fileIdx ?? -2) + 1);

/** The Real-Debrid link for the release's file among the torrent's selected files. */
function rdChosenLink(info: RdInfo, release: Release): string | null {
	const chosen = rdChosenFile(info, release);
	const links = info.links ?? [];
	if (!chosen || !links.length) return null;
	const selected = (info.files ?? []).filter((f) => f.selected === 1);
	const at = selected.findIndex((f) => f.id === chosen.id);
	if (at >= 0 && at < links.length) return links[at];
	// (A file list without selection flags: one link is the one file asked for.)
	return selected.length === 0 && links.length === 1 ? links[0] : null;
}

/** Find a torrent by hash in a Real-Debrid account, walking past the first 100. */
async function rdTorrentByHash(base: string, auth: Record<string, string>, hash: string): Promise<string | null> {
	for (let page = 1; page <= 20; page++) {
		const list = await ask<{ id: string; hash?: string }[]>(`${base}/torrents?limit=100&page=${page}`, { headers: auth }).catch(() => []);
		if (!Array.isArray(list) || !list.length) break;
		const found = list.find((one) => one.hash?.toLowerCase() === hash.toLowerCase());
		if (found?.id) return found.id;
		if (list.length < 100) break;
	}
	return null;
}

function realDebrid(key: string): Service {
	const base = BASE.realdebrid;
	const auth = { Authorization: `Bearer ${key}` };
	const infoOf = (id: string) => ask<RdInfo>(`${base}/torrents/info/${id}`, { headers: auth });
	/** A torrent of this hash already in the account (Real-Debrid refuses adding it again as already active). */
	const existing = (hash: string): Promise<string | null> => rdTorrentByHash(base, auth, hash);
	const add = async (release: Release): Promise<{ id: string; mine: boolean } | null> => {
		try {
			const added = await ask<{ id: string }>(`${base}/torrents/addMagnet`, { method: 'POST', headers: auth, body: form({ magnet: magnet(release.hash) }) });
			return added?.id ? { id: added.id, mine: true } : null;
		} catch (e) {
			// (Code 33: "already active": use the copy already in the account, and never delete it.)
			if (e instanceof DebridProblem && (e.code === 33 || /already|active/i.test(e.message))) {
				const id = await existing(release.hash);
				return id ? { id, mine: false } : null;
			}
			throw e;
		}
	};
	return {
		async check() {
			const me = await ask<{ username?: string; type?: string; expiration?: string }>(`${base}/user`, { headers: auth });
			if (me?.type !== 'premium') throw new DebridProblem(`${me?.username ?? 'This account'} isn't premium on Real-Debrid`);
			return paidUntil(me.username, me.expiration);
		},
		// (No way to ask without adding since late 2024: the torrent is added, and deleted again unless it's ready.)
		async link(release) {
			const got = await add(release);
			if (!got) return null;
			const { id, mine } = got;
			const remove = () => (mine ? ask(`${base}/torrents/delete/${id}`, { method: 'DELETE', headers: auth }).catch(() => null) : Promise.resolve(null));
			try {
				let now = await infoOf(id);
				for (let i = 0; i < 4 && now.status === 'magnet_conversion'; i++) {
					await new Promise((r) => setTimeout(r, 700));
					now = await infoOf(id);
				}
				if (now.status === 'waiting_files_selection') {
					const file = rdChosenFile(now, release);
					if (!file) {
						await remove();
						return null;
					}
					await ask(`${base}/torrents/selectFiles/${id}`, { method: 'POST', headers: auth, body: form({ files: String(file.id) }) });
					now = await infoOf(id);
				}
				const link = now.status === 'downloaded' ? rdChosenLink(now, release) : null;
				if (!link) {
					await remove();
					return null;
				}
				const open = await ask<{ download?: string }>(`${base}/unrestrict/link`, { method: 'POST', headers: auth, body: form({ link }) });
				return open.download ?? null;
			} catch (e) {
				await remove();
				throw e;
			}
		}
	};
}

type TorBoxFile = { id: number; name: string; short_name?: string; size: number };
type TorBoxItem = { id: number; hash?: string; progress?: number; seeds?: number; download_finished?: boolean; download_present?: boolean; download_state?: string; files?: TorBoxFile[] };
type TorBoxAnswer<T> = { success?: boolean; error?: string | null; detail?: string; data?: T };

/** One torrent on the account; `mylist?id=` answers with an object, and with a list if the service says so. */
async function torBoxItem(base: string, auth: Record<string, string>, id: string): Promise<TorBoxItem | null> {
	const listed = await ask<TorBoxAnswer<TorBoxItem | TorBoxItem[]>>(`${base}/torrents/mylist?id=${encodeURIComponent(id)}&bypass_cache=true`, { headers: auth });
	const data = listed.data;
	return Array.isArray(data) ? (data[0] ?? null) : (data ?? null);
}

/**
 * Adds a torrent (multipart, as TorBox requires). Returns its id, or null when `cachedOnly` was
 * asked and TorBox doesn't have it. A torrent already on the account is used again by its id.
 */
async function torBoxCreate(base: string, auth: Record<string, string>, release: Release, cachedOnly: boolean): Promise<string | null> {
	const fields: Record<string, string> = { magnet: magnet(release.hash), allow_zip: 'false' };
	if (cachedOnly) fields.add_only_if_cached = 'true';
	try {
		const made = await ask<TorBoxAnswer<{ torrent_id: number }>>(`${base}/torrents/createtorrent`, { method: 'POST', headers: auth, body: multipart(fields) });
		if (made.data?.torrent_id) return String(made.data.torrent_id);
		if (made.success === false) {
			if (cachedOnly && (made.error === 'DOWNLOAD_NOT_CACHED' || /not cached/i.test(made.detail ?? ''))) return null;
			throw new DebridProblem(made.detail || made.error || "TorBox didn't take it", made.error ?? undefined);
		}
		return null;
	} catch (e) {
		if (e instanceof DebridProblem) {
			if (cachedOnly && (/DOWNLOAD_NOT_CACHED/i.test(String(e.code ?? '')) || /DOWNLOAD_NOT_CACHED|not cached/i.test(e.message))) return null;
			if (String(e.code) === 'DUPLICATE_ITEM' || /duplicate|already exists/i.test(`${e.code ?? ''} ${e.message}`)) {
				// (Already on the account: not a failure, use the item that's there.)
				const listed = await ask<TorBoxAnswer<TorBoxItem[]>>(`${base}/torrents/mylist`, { headers: auth }).catch(() => null);
				const found = (Array.isArray(listed?.data) ? listed.data : []).find((one) => one.hash?.toLowerCase() === release.hash.toLowerCase());
				if (found?.id) return String(found.id);
				if (cachedOnly) return null;
			}
		}
		throw e;
	}
}

function torBox(key: string): Service {
	const base = BASE.torbox;
	const auth = { Authorization: `Bearer ${key}` };
	return {
		async check() {
			const me = await ask<TorBoxAnswer<{ email?: string; plan?: number; premium_expires_at?: string }>>(`${base}/user/me`, { headers: auth });
			const plan = me.data?.plan ?? 0;
			return plan > 0 ? paidUntil(me.data?.email, me.data?.premium_expires_at) : [me.data?.email, 'free plan'].filter(Boolean).join(' · ');
		},
		async cachedOf(hashes) {
			const answer = await ask<TorBoxAnswer<{ hash: string }[] | Record<string, unknown> | null>>(`${base}/torrents/checkcached?format=list&list_files=false&hash=${hashes.join(',')}`, { headers: auth });
			const data = answer.data;
			const list = Array.isArray(data) ? data.map((d) => d.hash) : data ? Object.keys(data) : [];
			return new Set(list.map((h) => h.toLowerCase()));
		},
		async link(release) {
			// (Cached-only: a miss adds nothing and doesn't use the account's uncached downloads.)
			const id = await torBoxCreate(base, auth, release, true);
			if (!id) return null;
			let item = await torBoxItem(base, auth, id).catch(() => null);
			for (let i = 0; i < 3 && item && !item.files?.length; i++) {
				await new Promise((r) => setTimeout(r, 400));
				item = await torBoxItem(base, auth, id).catch(() => null);
			}
			const files = item?.files ?? [];
			const file = pickFileOf(files, release, (f) => f.short_name || f.name, (f) => f.size, (_, i) => i === release.fileIdx);
			if (!file) return null;
			const link = await ask<TorBoxAnswer<string>>(`${base}/torrents/requestdl?token=${encodeURIComponent(key)}&torrent_id=${id}&file_id=${file.id}&zip_link=false`, { headers: auth });
			return typeof link.data === 'string' ? link.data : null;
		}
	};
}

type AllDebridAnswer<T> = { status?: string; data?: T; error?: { code?: string; message?: string } };
type AllDebridNode = { n: string; s?: number; l?: string; e?: AllDebridNode[] };

const alldebridFlat = (nodes: AllDebridNode[], into: AllDebridNode[] = []): AllDebridNode[] => {
	for (const node of nodes) node.e ? alldebridFlat(node.e, into) : into.push(node);
	return into;
};

function alldebridSure<T>(answer: AllDebridAnswer<T>): T {
	if (answer.status !== 'success' || !answer.data) {
		const code = answer.error?.code ?? '';
		throw new DebridProblem(/AUTH|APIKEY/i.test(code) ? 'The debrid key was refused (check it in Settings → Services)' : answer.error?.message || 'AllDebrid said no', code || undefined);
	}
	return answer.data;
}

/** The direct link for the release's file inside a magnet already on the AllDebrid account. */
async function alldebridUnlock(base: string, auth: Record<string, string>, id: string | number, release: Release): Promise<string | null> {
	const listed = alldebridSure(await ask<AllDebridAnswer<{ magnets: { id: number; files?: AllDebridNode[] }[] }>>(`${base}/v4/magnet/files?agent=${AGENT}&id[]=${id}`, { headers: auth }));
	const files = alldebridFlat(listed.magnets?.[0]?.files ?? []).filter((f) => f.l);
	const file = pickFileOf(files, release, (f) => f.n, (f) => f.s ?? 0, (_, i) => i === release.fileIdx);
	if (!file?.l) return null;
	const open = alldebridSure(await ask<AllDebridAnswer<{ link?: string }>>(`${base}/v4/link/unlock?agent=${AGENT}&link=${encodeURIComponent(file.l)}`, { headers: auth }));
	return open.link ?? null;
}

function allDebrid(key: string): Service {
	const base = BASE.alldebrid;
	const auth = { Authorization: `Bearer ${key}` };
	return {
		async check() {
			const me = alldebridSure(await ask<AllDebridAnswer<{ user?: { username?: string; isPremium?: boolean; premiumUntil?: number } }>>(`${base}/v4/user?agent=${AGENT}`, { headers: auth }));
			if (!me.user?.isPremium) throw new DebridProblem(`${me.user?.username ?? 'This account'} isn't premium on AllDebrid`);
			return paidUntil(me.user.username, me.user.premiumUntil && me.user.premiumUntil * 1000);
		},
		async link(release) {
			// (AllDebrid has no non-mutating check: uploading is the check, and a hash already on the
			// account keeps its id. Note what was there first and never delete a magnet Catalog didn't add.)
			let owned: Set<number> | null = null;
			try {
				const before = await ask<AllDebridAnswer<{ magnets?: { id: number }[] | { id: number } }>>(`${base}/v4.1/magnet/status?agent=${AGENT}`, { headers: auth });
				const listed = before?.data?.magnets;
				if (before?.status === 'success' && listed) owned = new Set((Array.isArray(listed) ? listed : [listed]).map((m) => m.id));
			} catch {}
			const up = alldebridSure(await ask<AllDebridAnswer<{ magnets: { id: number; ready?: boolean }[] }>>(`${base}/v4/magnet/upload?agent=${AGENT}`, { method: 'POST', headers: auth, body: form({ 'magnets[]': magnet(release.hash) }) }));
			const added = up.magnets?.[0];
			if (!added?.id) return null;
			if (!added.ready) {
				if (owned && !owned.has(added.id)) await ask(`${base}/v4/magnet/delete?agent=${AGENT}&id=${added.id}`, { headers: auth }).catch(() => null);
				return null;
			}
			return await alldebridUnlock(base, auth, added.id, release);
		}
	};
}

function premiumize(key: string): Service {
	const base = BASE.premiumize;
	const withKey = (path: string) => `${base}${path}${path.includes('?') ? '&' : '?'}apikey=${encodeURIComponent(key)}`;
	type Answer = { status?: string; message?: string };
	const sure = <T extends Answer>(answer: T): T => {
		if (answer.status !== 'success') throw new DebridProblem(/key|auth/i.test(answer.message ?? '') ? 'The debrid key was refused (check it in Settings → Services)' : answer.message || 'Premiumize said no');
		return answer;
	};
	return {
		async check() {
			const me = sure(await ask<Answer & { customer_id?: string | number; premium_until?: number | false }>(withKey('/account/info')));
			if (!me.premium_until) throw new DebridProblem("This account isn't premium on Premiumize");
			return paidUntil(`Account ${me.customer_id}`, me.premium_until * 1000);
		},
		async cachedOf(hashes) {
			const answer = sure(await ask<Answer & { response?: boolean[] }>(withKey(`/cache/check?${hashes.map((h) => `items[]=${h}`).join('&')}`)));
			return new Set(hashes.filter((_, i) => answer.response?.[i]));
		},
		async link(release) {
			const answer = sure(
				await ask<Answer & { content?: { path: string; size: number; link?: string; stream_link?: string; transcode_status?: string }[] }>(withKey('/transfer/directdl'), {
					method: 'POST',
					body: form({ src: magnet(release.hash) })
				})
			);
			const file = pickFileOf(answer.content ?? [], release, (f) => f.path, (f) => f.size);
			// (Premiumize's own browser-ready copy when it has made one: its sound is always AAC.)
			return (file?.transcode_status === 'finished' && file.stream_link) || file?.link || null;
		}
	};
}

function serviceFor(service: DebridService, key: string): Service {
	if (service === 'realdebrid') return realDebrid(key);
	if (service === 'torbox') return torBox(key);
	if (service === 'alldebrid') return allDebrid(key);
	return premiumize(key);
}

/** Settings → Services' Check: who the key belongs to, or why it can't be used. */
export async function checkDebridKey(service: DebridService, key: string): Promise<{ ok: boolean; message: string }> {
	try {
		return { ok: true, message: await serviceFor(service, key).check() };
	} catch (e) {
		return { ok: false, message: e instanceof DebridProblem ? e.message : `${serviceName(service)} couldn't be reached` };
	}
}

/* ------------------------------------------------ a copy's link */

const known = new Map<string, { at: number; url: string | null; why: string; name: string }>();
const asking = new Map<string, Promise<DebridAnswer>>();
export const debridAccountKey = (service: DebridService, key: string) => `${service}|${createHash('sha256').update(key).digest('hex')}`;
export type DebridAnswer = { url: string | null; why: string; name: string };

/** How many releases are tried one by one where the service can't say for many at once. */
const TRY_MOST = 5;

/**
 * The direct link for a debrid copy (`why` says what went wrong when there's none; `name` is
 * the release played). Kept 3 hours when found, 30 minutes when nothing was ready.
 */
export function debridStream(shareKey: string, fresh = false): Promise<DebridAnswer> {
	const what = parseDebridShareKey(shareKey);
	const on = debridSetting();
	if (!what || !on) return Promise.resolve({ url: null, why: 'Debrid is off (Settings → Services)', name: '' });
	const cacheKey = `${debridAccountKey(on.service, on.key)}|${shareKey}`;
	const kept = known.get(cacheKey);
	if (kept && !fresh && Date.now() - kept.at < (kept.url ? 180 : 30) * MINUTE) return Promise.resolve(kept);
	const under = asking.get(cacheKey);
	if (under) return under;
	const result = find(what, on.service, on.key)
		.then((answer) => {
			// (Not kept when the service couldn't be asked: the next try asks again.)
			if (answer.url || answer.why.startsWith('No ')) {
				if (known.size >= 400 && !known.has(cacheKey)) known.delete(known.keys().next().value as string);
				known.delete(cacheKey);
				known.set(cacheKey, { ...answer, at: Date.now() });
			}
			return answer;
		})
		.finally(() => asking.delete(cacheKey));
	asking.set(cacheKey, result);
	return result;
}

async function find(what: What & { quality: Wanted }, service: DebridService, key: string): Promise<DebridAnswer> {
	const releases = await torrentioReleases(what);
	if (releases === null) return { url: null, why: "Torrentio couldn't be asked (or TMDB has no IMDb id for this)", name: '' };
	const list = ranked(releases, what.quality, what.type);
	if (!list.length) return { url: null, why: `No ${what.quality === '2160p' ? '4K' : '1080p'} release with sound Catalog can play`, name: '' };
	return readyLink(list, service, key);
}

/* ------------------------------------------------ getting one that isn't ready */

/**
 * Where a release the service doesn't have yet stands: its link once its servers have it, how
 * far along they are, or why it can't be had. Used for Nyaa's picks (nyaa.ts), which are often
 * old fan releases nobody has asked a debrid service for: the service downloads it from the
 * torrent's sharers on its own servers (this computer never joins the torrent), and it's kept in
 * the account, so asking again later finds it further along or done.
 */
export type Getting = { url: string | null; percent: number; why: string; failed: boolean };

/** The torrent added to the account for a release's file, kept so it's asked about, not added again. */
const gettingKey = (account: string, release: Release) => `debrid-getting|${account}|${release.hash}|${release.filename}`;

function remembered(account: string, release: Release): string | null {
	const kept = getOrderCache(gettingKey(account, release));
	return kept && Date.now() - kept.at < 14 * 24 * 60 * MINUTE ? String(kept.value) : null;
}
const remember = (account: string, release: Release, id: string) => saveOrderCache(gettingKey(account, release), id, Date.now());
const forget = (account: string, release: Release) => saveOrderCache(gettingKey(account, release), '', 0);

const along = (name: string, percent: number, sharing?: number) =>
	`${name} is getting it: ${Math.floor(percent)}%${sharing !== undefined ? `, from ${sharing} sharing` : ''}`;

async function getRealDebrid(release: Release, key: string): Promise<Getting> {
	const account = debridAccountKey('realdebrid', key);
	const base = BASE.realdebrid;
	const auth = { Authorization: `Bearer ${key}` };
	let id = remembered(account, release);
	let info: RdInfo | null = id ? await ask<RdInfo>(`${base}/torrents/info/${id}`, { headers: auth }).catch(() => null) : null;
	if (!info) {
		try {
			const added = await ask<{ id: string }>(`${base}/torrents/addMagnet`, { method: 'POST', headers: auth, body: form({ magnet: magnet(release.hash) }) });
			id = added.id;
		} catch (e) {
			if (!(e instanceof DebridProblem) || !(e.code === 33 || /already|active/i.test(e.message))) throw e;
			// (Already in the account: carry on with that copy, past the first 100.)
			id = await rdTorrentByHash(base, auth, release.hash);
		}
		if (!id) {
			forget(account, release);
			return { url: null, percent: 0, why: "Real-Debrid didn't take it", failed: true };
		}
		remember(account, release, id);
		info = await ask<RdInfo>(`${base}/torrents/info/${id}`, { headers: auth });
		for (let i = 0; i < 4 && info.status === 'magnet_conversion'; i++) {
			await new Promise((r) => setTimeout(r, 700));
			info = await ask<RdInfo>(`${base}/torrents/info/${id}`, { headers: auth });
		}
	}
	// Select the file this pick wants if the torrent is waiting for a choice, or if it's the account's
	// own copy with another episode of a pack selected.
	if (info.status === 'waiting_files_selection' || (info.status === 'downloaded' && !rdChosenLink(info, release))) {
		const file = rdChosenFile(info, release);
		if (!file) return { url: null, percent: 0, why: 'Real-Debrid found no video in it', failed: true };
		if (file.selected !== 1) {
			await ask(`${base}/torrents/selectFiles/${id}`, { method: 'POST', headers: auth, body: form({ files: String(file.id) }) });
			info = await ask<RdInfo>(`${base}/torrents/info/${id}`, { headers: auth });
		}
	}
	if (info.status === 'magnet_conversion') return { url: null, percent: 0, why: 'Real-Debrid is looking for people sharing it', failed: false };
	if (info.status === 'downloaded') {
		const link = rdChosenLink(info, release);
		if (link) {
			const open = await ask<{ download?: string }>(`${base}/unrestrict/link`, { method: 'POST', headers: auth, body: form({ link }) });
			return { url: open.download ?? null, percent: 100, why: open.download ? '' : "Real-Debrid didn't give a link", failed: !open.download };
		}
		// (Downloads sometimes reports done a moment before the links show up: ask again later.)
		return { url: null, percent: 100, why: along('Real-Debrid', 100, info.seeders), failed: false };
	}
	if (/^(magnet_error|error|virus|dead)$/.test(info.status)) {
		forget(account, release);
		await ask(`${base}/torrents/delete/${id}`, { method: 'DELETE', headers: auth }).catch(() => null);
		return { url: null, percent: 0, why: `Real-Debrid couldn't get it (${info.status.replace('_', ' ')})`, failed: true };
	}
	return { url: null, percent: info.progress ?? 0, why: along('Real-Debrid', info.progress ?? 0, info.seeders), failed: false };
}

async function getTorBox(release: Release, key: string): Promise<Getting> {
	const account = debridAccountKey('torbox', key);
	const base = BASE.torbox;
	const auth = { Authorization: `Bearer ${key}` };
	let id = remembered(account, release);
	if (!id) {
		const made = await torBoxCreate(base, auth, release, false);
		if (!made) return { url: null, percent: 0, why: "TorBox didn't take it", failed: true };
		id = made;
		remember(account, release, id);
	}
	let item = await torBoxItem(base, auth, id).catch(() => null);
	if (!item) {
		forget(account, release);
		return { url: null, percent: 0, why: 'TorBox no longer has it: ask again', failed: false };
	}
	if (/^(error|failed|stalled \(no seeds\))$/i.test(item.download_state ?? '') && !item.download_present) {
		return { url: null, percent: (item.progress ?? 0) * 100, why: `TorBox is waiting for someone to share it (${item.download_state})`, failed: false };
	}
	// (Ready to download: both `download_finished` and `download_present`, as TorBox's docs say.)
	if (item.download_finished && item.download_present) {
		// (The file list can arrive a moment after the download finishes.)
		for (let i = 0; i < 3 && !item.files?.length; i++) {
			await new Promise((r) => setTimeout(r, 400));
			item = (await torBoxItem(base, auth, id).catch(() => null)) ?? item;
		}
		if (!item.files?.length) return { url: null, percent: 100, why: 'TorBox is still preparing the files', failed: false };
		const file = pickFileOf(item.files, release, (f) => f.short_name || f.name, (f) => f.size, (_, i) => i === release.fileIdx);
		if (!file) return { url: null, percent: 100, why: 'TorBox found no video in it', failed: true };
		const link = await ask<TorBoxAnswer<string>>(`${base}/torrents/requestdl?token=${encodeURIComponent(key)}&torrent_id=${id}&file_id=${file.id}&zip_link=false`, { headers: auth });
		return { url: typeof link.data === 'string' ? link.data : null, percent: 100, why: typeof link.data === 'string' ? '' : "TorBox didn't give a link", failed: typeof link.data !== 'string' };
	}
	return { url: null, percent: (item.progress ?? 0) * 100, why: along('TorBox', (item.progress ?? 0) * 100, item.seeds), failed: false };
}

async function getAllDebrid(release: Release, key: string): Promise<Getting> {
	const account = debridAccountKey('alldebrid', key);
	const base = BASE.alldebrid;
	const auth = { Authorization: `Bearer ${key}` };
	type Magnet = { id: number; statusCode?: number; status?: string; downloaded?: number; size?: number; seeders?: number };
	let id = remembered(account, release);
	if (!id) {
		const up = alldebridSure(await ask<AllDebridAnswer<{ magnets: { id: number; error?: { message?: string } }[] }>>(`${base}/v4/magnet/upload?agent=${AGENT}`, { method: 'POST', headers: auth, body: form({ 'magnets[]': magnet(release.hash) }) }));
		const added = up.magnets?.[0];
		if (!added?.id) return { url: null, percent: 0, why: added?.error?.message || "AllDebrid didn't take it", failed: true };
		id = String(added.id);
		remember(account, release, id);
	}
	const status = await ask<AllDebridAnswer<{ magnets?: Magnet | Magnet[] }>>(`${base}/v4.1/magnet/status?agent=${AGENT}&id=${id}`, { headers: auth });
	if (status?.status !== 'success') {
		const code = status?.error?.code ?? '';
		if (/AUTH|APIKEY/i.test(code)) throw new DebridProblem('The debrid key was refused (check it in Settings → Services)', code);
		if (/MAGNET_INVALID_ID/i.test(code)) {
			forget(account, release);
			return { url: null, percent: 0, why: 'AllDebrid no longer has it: ask again', failed: false };
		}
		// Any other refusal (rate limit, maintenance, a wobble) is temporary: keep the id and say so.
		return { url: null, percent: 0, why: status?.error?.message || 'AllDebrid answered an error: ask again shortly', failed: false };
	}
	const m = Array.isArray(status?.data?.magnets) ? status.data?.magnets[0] : status?.data?.magnets;
	if (!m) {
		forget(account, release);
		return { url: null, percent: 0, why: 'AllDebrid no longer has it: ask again', failed: false };
	}
	if (m.statusCode === 4) {
		// (Its magnet is already on the account: unlock the chosen file in place, don't upload again.)
		try {
			const url = await alldebridUnlock(base, auth, id, release);
			return { url, percent: 100, why: url ? '' : "AllDebrid didn't give a link", failed: !url };
		} catch (e) {
			return { url: null, percent: 100, why: e instanceof DebridProblem ? e.message : "AllDebrid didn't give a link", failed: true };
		}
	}
	if ((m.statusCode ?? 0) >= 5) {
		forget(account, release);
		return { url: null, percent: 0, why: `AllDebrid couldn't get it (${m.status ?? 'error'})`, failed: true };
	}
	const percent = m.size ? ((m.downloaded ?? 0) / m.size) * 100 : 0;
	return { url: null, percent, why: along('AllDebrid', percent, m.seeders), failed: false };
}

async function getPremiumize(release: Release, key: string): Promise<Getting> {
	const account = debridAccountKey('premiumize', key);
	const base = BASE.premiumize;
	const withKey = (path: string) => `${base}${path}${path.includes('?') ? '&' : '?'}apikey=${encodeURIComponent(key)}`;
	type Transfer = { id: string; status: string; progress?: number; message?: string };
	let id = remembered(account, release);
	if (!id) {
		const made = await ask<{ status?: string; id?: string; message?: string }>(withKey('/transfer/create'), { method: 'POST', body: form({ src: magnet(release.hash) }) });
		if (made.status !== 'success' || !made.id) return { url: null, percent: 0, why: made.message || "Premiumize didn't take it", failed: true };
		id = made.id;
		remember(account, release, id);
	}
	const list = await ask<{ transfers?: Transfer[] }>(withKey('/transfer/list'));
	const t = list.transfers?.find((one) => one.id === id);
	if (!t || /^(finished|seeding)$/.test(t.status)) {
		// Done (it's then in Premiumize's cache), or gone from the list: either way, ask for the file.
		const url = await debridLink('premiumize', key, release);
		if (url) return { url, percent: 100, why: '', failed: false };
		forget(account, release);
		return { url: null, percent: 0, why: t ? "Premiumize didn't give a link" : 'Premiumize no longer has it: ask again', failed: Boolean(t) };
	}
	if (/^(error|deleted|banned|timeout)$/.test(t.status)) {
		forget(account, release);
		return { url: null, percent: 0, why: `Premiumize couldn't get it (${t.message || t.status})`, failed: true };
	}
	const percent = (t.progress ?? 0) * 100;
	return { url: null, percent, why: along('Premiumize', percent), failed: false };
}

/** A cached release's link through the service's usual way (`link`), or null. */
const debridLink = (service: DebridService, key: string, release: Release) => serviceFor(service, key).link(release).catch(() => null);

/**
 * A release's file from the debrid service: its link when ready, else the service is set to get
 * it (or asked how far along it is). Never throws.
 */
export async function getOnDebrid(release: Release, service: DebridService, key: string): Promise<Getting> {
	const name = serviceName(service);
	try {
		if (service === 'realdebrid') return await getRealDebrid(release, key);
		if (service === 'torbox') return await getTorBox(release, key);
		if (service === 'alldebrid') return await getAllDebrid(release, key);
		return await getPremiumize(release, key);
	} catch (e) {
		return { url: null, percent: 0, why: e instanceof DebridProblem ? e.message : `${name} couldn't be reached`, failed: false };
	}
}

/**
 * The first of these releases (best first) the debrid service has ready, as a direct link. Also
 * used for a Stremio addon's torrents (addons.ts).
 */
export async function readyLink(list: Release[], service: DebridService, key: string): Promise<DebridAnswer> {
	const name = serviceName(service);
	const debrid = serviceFor(service, key);
	try {
		let tryList = list.slice(0, TRY_MOST);
		if (debrid.cachedOf) {
			const ready = await debrid.cachedOf(list.slice(0, 40).map((r) => r.hash));
			tryList = list.filter((r) => ready.has(r.hash)).slice(0, TRY_MOST);
			if (!tryList.length) return { url: null, why: `No release is ready on ${name} right now`, name: '' };
		}
		let failed = false;
		for (const release of tryList) {
			const url = await debrid.link(release).catch((e) => {
				if (e instanceof DebridProblem && /refused/.test(e.message)) throw e;
				failed = true;
				return null;
			});
			if (url) return { url, why: '', name: release.filename || release.name };
		}
		if (failed) return { url: null, why: `${name} couldn't be reached`, name: '' };
		return { url: null, why: `No release is ready on ${name} right now`, name: '' };
	} catch (e) {
		return { url: null, why: e instanceof DebridProblem ? e.message : `${name} couldn't be reached`, name: '' };
	}
}
