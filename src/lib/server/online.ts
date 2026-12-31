/**
 * Catalog online: this Catalog talking to the meeting point (the `cloud/` folder, a small server on
 * Cloudflare), for the things that need more than one house: problem reports that send themselves,
 * friends and what they're watching, watching together, one person's progress in step on two
 * computers, work shared between houses, and a TV finding its computer by a short code.
 *
 * What's sent is only ever names, titles, progress and small notes. Never the TMDB key, the Febbox
 * sign-in or anything else from the `settings` table, and never video.
 *
 * This computer is a "house" there: it registers once with the join code (Settings → Online) and
 * keeps the key it's given in `settings` (which is never exported). Each profile of the house is
 * its own person there (an "account"); a person on two computers joins them with a code, or by
 * signing in with Google.
 */
import { createHash } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import { db } from './db';
import { readSettings, updateSettings, type Settings } from './settings';
import { getOrderCache, listProfiles, saveOrderCache } from './db/queries';
import { WATCHED_SQL } from '$lib/constants';
import { libraryStats } from './profileStats';
import { localDay } from './watchDays';
import { mangaReadLately } from './mangaProgress';
import { takeListRow } from './myLists';
import { mangaTitleKey } from '$lib/manga';
import { hiddenMarks } from '$lib/hiddenTitles';
import { releaseParts } from '$lib/release';
import { watchTypeOf } from '$lib/watchType';
import { whichPlace } from '$lib/progress';
import { appVersion } from './updater';
import { reportContext } from './reportContext';
import { readLook, shareLook } from '$lib/look';
import { readCustomTheme } from '$lib/customTheme';
import { DEFAULT_ACCENT } from '$lib/accent';
import { backgroundFrom } from '$lib/background';
import { logoFrom } from '$lib/logo';
import { LOOK_PICTURE_DATA, LOOK_PICTURE_KINDS, LOOK_PICTURE_MOST, type LookPictureKind } from '$lib/lookPictures';
import { ownLookPictureFile, saveSentLookPictures, sentLookPictures } from './lookPictures';

/** Where the meeting point is. (Changed only if the server is ever moved.) */
export const ONLINE_URL = 'https://catalog-meeting.catalog-meet-f5725.workers.dev';

export type OnlineAnswer<T = unknown> = { ok: boolean; status: number; data: T | null; error: string };

type Saved = { house: string; key: string } | null;

/** This computer's place at the meeting point, while it's online (null when it never joined, or is offline for now). */
function saved(): Saved {
	const { onlineHouse, onlineKey, onlineOff } = readSettings();
	return onlineHouse && onlineKey && onlineOff !== '1' ? { house: onlineHouse, key: onlineKey } : null;
}

export const onlineConnected = () => saved() !== null;
/** Joined once, whether or not it's online now: coming back needs no join code. */
export const onlineJoined = () => Boolean(readSettings().onlineHouse && readSettings().onlineKey);
const serverUrl = () => (readSettings().onlineUrl || ONLINE_URL).replace(/\/+$/, '');
const houseName = () => (readSettings().onlineName || hostname() || 'A computer').slice(0, 40);

/** One question to the meeting point, as this house and (when given) one of its profiles. */
export async function cloud<T = unknown>(
	path: string,
	options: { method?: string; body?: unknown; profile?: number; admin?: boolean | string; open?: boolean; timeout?: number } = {}
): Promise<OnlineAnswer<T>> {
	const who = saved();
	if (!who && !options.open && !options.admin) return { ok: false, status: 0, data: null, error: "This Catalog isn't online yet" };
	// A device still picking a profile has no number yet: never send a negative profile (the
	// Worker would clamp it to 0, the owner's account).
	if (options.profile !== undefined && (!Number.isInteger(options.profile) || options.profile < 0)) {
		return { ok: false, status: 0, data: null, error: 'No profile picked' };
	}
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	if (who && !options.open) {
		headers.Authorization = `Bearer ${who.house}.${who.key}`;
		headers['X-Catalog-Profile'] = String(options.profile ?? 0);
		// The profile's own name here, for the person it becomes there the first time.
		const name = profileName(options.profile ?? 0);
		if (name) headers['X-Catalog-Name'] = encodeURIComponent(name);
	}
	// (A string is a key being tried before it's kept: `tryOwnerKey`.)
	if (options.admin) headers['X-Catalog-Admin'] = typeof options.admin === 'string' ? options.admin : (readSettings().onlineAdminKey ?? '');
	try {
		const response = await fetch(serverUrl() + path, {
			method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
			signal: AbortSignal.timeout(options.timeout ?? 15_000)
		});
		const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
		return { ok: response.ok, status: response.status, data: response.ok ? data : null, error: response.ok ? '' : (data?.error ?? `The server answered ${response.status}`) };
	} catch {
		return { ok: false, status: 0, data: null, error: "The server couldn't be reached" };
	}
}

type ServerInfo = { seenAll?: number; library?: number; push?: number; mangaLately?: number; lists?: number };
let infoRequest: { url: string; expires: number; result: Promise<ServerInfo | null> } | undefined;

export function onlineServerInfo(): Promise<ServerInfo | null> {
	const url = serverUrl();
	if (infoRequest?.url === url && Date.now() < infoRequest.expires) return infoRequest.result;
	const previous = infoRequest?.url === url ? infoRequest.result : null;
	const request = {
		url,
		expires: Infinity,
		result: cloud<ServerInfo>('/v1/info', { open: true, timeout: 10_000 }).then((answer) => {
			request.expires = Date.now() + (answer.data ? 60 * 60_000 : 15_000);
			return answer.data ?? previous;
		})
	};
	infoRequest = request;
	return request.result;
}

/** A profile's name on this computer ('' for the owner's while it has never been named). */
function profileName(profile: number): string {
	try {
		const found = listProfiles().find((one) => one.id === profile);
		return found && !(profile === 0 && found.name === 'Me') ? found.name : '';
	} catch {
		return '';
	}
}

/**
 * Pictures already fetched, by person, kind and version (the `?v=` the page asks with): a profile
 * opened again shows its banner at once instead of asking the server (owner, 2026-11-18: a banner
 * profile took 4 s). The newest 40 are kept.
 */
const pictures = new Map<string, { bytes: ArrayBuffer; type: string }>();

/**
 * `background`/`logo`: the pictures in someone's look (src/lib/lookPictures.ts), friends only like a
 * banner; `profile`: the picture behind their profile page (NameStyle.pageBg).
 */
type PictureKind = 'avatar' | 'banner' | 'profile' | LookPictureKind;

/**
 * Someone's picture from the meeting point (Settings → Online), as the image itself.
 * Null when they have none or the server can't be reached.
 */
export async function cloudPicture(account: string, kind: PictureKind = 'avatar', profile = 0, version = ''): Promise<{ bytes: ArrayBuffer; type: string } | null> {
	const key = version ? `${kind}|${account}|${version}|${kind === 'avatar' ? '' : profile}` : '';
	const kept = key ? pictures.get(key) : undefined;
	if (kept) return kept;
	const picture = await fetchPicture(account, kind, profile);
	if (picture && key) {
		pictures.set(key, picture);
		if (pictures.size > 40) pictures.delete(pictures.keys().next().value!);
	}
	return picture;
}

async function fetchPicture(account: string, kind: PictureKind, profile: number): Promise<{ bytes: ArrayBuffer; type: string } | null> {
	const who = saved();
	if (!who || !/^[A-Z0-9]{16}$/.test(account)) return null;
	try {
		// (A banner is only for friends: the server asks who is looking, so the profile goes along.)
		const where = kind === 'background' || kind === 'logo' || kind === 'profile' ? `look-picture/${account}/${kind}` : `${kind}/${account}`;
		const response = await fetch(`${serverUrl()}/v1/${where}`, { headers: { Authorization: `Bearer ${who.house}.${who.key}`, 'X-Catalog-Profile': String(profile) }, signal: AbortSignal.timeout(15_000) });
		const type = response.headers.get('content-type') ?? '';
		if (!response.ok || !(kind === 'avatar' ? /^image\/(jpeg|png|webp)$/ : /^image\/(jpeg|png|webp|gif)$/).test(type)) return null;
		return { bytes: await response.arrayBuffer(), type };
	} catch {
		return null;
	}
}

/** The computer's own name (what a person was called online when nothing else was given). */
export const computerName = () => houseName();

/**
 * This computer joins, with the join code the owner gave out, and `name` is what the profile
 * joining is called online (asked for: people were named after their PC, 2026-11-14).
 */
export async function connectOnline(joinCode: string, name = '', profile = 0, link = ''): Promise<OnlineAnswer> {
	// Back from "offline for now": the same computer and the same people as before.
	if (onlineJoined()) {
		updateSettings({ onlineOff: undefined });
		startOnline();
		return { ok: true, status: 200, data: null, error: '' };
	}
	// With `link` (the code from the person's other computer), this profile becomes that same person:
	// no join code and no new account.
	const body = link.trim() ? { link: link.trim().toUpperCase(), profile, name: houseName() } : { join: joinCode.trim().toUpperCase(), name: houseName() };
	const answer = await cloud<{ house: string; key: string; linked?: boolean }>('/v1/houses', { open: true, body });
	if (answer.ok && answer.data?.house && answer.data.key) {
		updateSettings({ onlineHouse: answer.data.house, onlineKey: answer.data.key });
		// The name typed in, for the profile that joined (the person is made by this, named so).
		if (name.trim() && !link.trim()) await cloud('/v1/me', { method: 'PUT', profile, body: { name: name.trim().slice(0, 30) } });
		startOnline();
	}
	return answer;
}

/**
 * This computer goes offline for now: nothing is sent or asked until it comes back. Its place and
 * key are kept, so its profiles are the same people, with the same friends, when it does (forgetting
 * them made everyone a stranger again, 2026-11-14).
 */
export function disconnectOnline(deletedProfile?: number): void {
	for (const { id } of listProfiles()) {
		if (id !== deletedProfile) void cloud('/v1/presence', { method: 'DELETE', profile: id });
	}
	updateSettings({ onlineOff: '1' });
	void import('./onlinePush').then((m) => m.stopPush()).catch(() => {});
}

/** Where this computer's socket for news goes (onlinePush.ts), and its key. Null while it isn't online. */
export function pushAddress(): { url: string; authorization: string } | null {
	const who = saved();
	return who ? { url: serverUrl(), authorization: `Bearer ${who.house}.${who.key}` } : null;
}

/* ------------------------------------------------------------ the switches (Settings → Online) */

export type OnlineSwitches = { reports: boolean; share: boolean; shared: boolean; along: boolean; autoJoin: boolean; chatButton: boolean; hideButton: boolean };

/**
 * On unless turned off: problem reports, sharing what's watched with friends, shared skip times, friends watching
 * along, and opening what the room starts without asking. Off unless turned on: the chat button, and Hide from friends
 * on title pages.
 */
export function onlineSwitches(): OnlineSwitches {
	const s = readSettings();
	return { reports: s.onlineReports !== '0', share: s.onlineShare !== '0', shared: s.onlineShared !== '0', along: s.onlineAlong !== '0', autoJoin: s.onlineAutoJoin !== '0', chatButton: s.onlineChatButton === '1', hideButton: s.onlineHideButton === '1' };
}

/** A JSON list of profile numbers from a setting ([] when there's none or it can't be read). */
export function profileList(text: string | undefined): number[] {
	try {
		const list = JSON.parse(text ?? '[]');
		return Array.isArray(list) ? list.filter((n) => Number.isInteger(n)) : [];
	} catch {
		return [];
	}
}

/**
 * The profiles whose progress is kept in step with their account: every profile, unless turned off
 * (owner, 2026-11-14: "who would sync their profiles for any reason other than syncing").
 */
export function syncProfiles(): number[] {
	const off = new Set(profileList(readSettings().onlineSyncOff));
	return listProfiles()
		.map((one) => one.id)
		.filter((id) => !off.has(id));
}

export function setSyncProfile(profile: number, on: boolean): void {
	const off = new Set(profileList(readSettings().onlineSyncOff));
	if (on) off.delete(profile);
	else off.add(profile);
	updateSettings({ onlineSyncOff: off.size ? JSON.stringify([...off]) : undefined });
	if (on) void syncNow(profile);
}

/* ------------------------------------------------------------ problem reports */

/**
 * The owner's key, typed into the Friends panel's "A friend's code" box (there's no box of its own,
 * so nobody else sees there's a key to try). Kept only when the server says it's right; the server
 * counts wrong tries per address. Friend codes are 12 characters at most, the key 43.
 */
export async function tryOwnerKey(text: string): Promise<boolean> {
	const key = text.trim();
	if (key.length < 20 || key.length > 200) return false;
	const answer = await cloud('/v1/reports?before=1', { admin: key });
	if (!answer.ok) return false;
	updateSettings({ onlineAdminKey: key });
	return true;
}

const reported = new Map<string, number>();
const REPORT_AGAIN_AFTER = 10 * 60 * 1000;

/** Addresses lose everything after "?": video links carry sign-ins in them. */
function scrub(value: unknown, depth = 0): unknown {
	if (typeof value === 'string') return value.replace(/(https?:\/\/[^\s?"']+)\?[^\s"']*/g, '$1?…').slice(0, 2000);
	if (depth > 6 || value === null || typeof value !== 'object') return value;
	if (Array.isArray(value)) return value.slice(0, 200).map((v) => scrub(v, depth + 1));
	return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrub(v, depth + 1)]));
}

/**
 * A problem sent to the owner by itself: a video that stopped to load, subtitles that wouldn't
 * match. One per title and kind every ten minutes. Nothing when reports are switched off.
 */
export function reportProblem(kind: string, title: string, details: Record<string, unknown>): boolean {
	if (!onlineConnected() || !onlineSwitches().reports) return false;
	const key = `${kind}|${title}`;
	const now = Date.now();
	if (now - (reported.get(key) ?? 0) < REPORT_AGAIN_AFTER) return false;
	reported.set(key, now);
	if (reported.size > 500) for (const [k, at] of reported) if (now - at > REPORT_AGAIN_AFTER) reported.delete(k);
	let version = '';
	try {
		version = appVersion();
	} catch {}
	void cloud('/v1/reports', { body: { kind, title, body: scrub({ version, at: new Date().toISOString(), details: { ...reportContext.getStore(), ...details } }) } });
	return true;
}

/*
 * Answers that say "that didn't work" on purpose (a json with a 5xx, a page's error(502)) never came to handleError, so
 * nobody heard of them. Not the ones another part reports better (the player its lookups and pieces), or that are only
 * one picture or a piece of video on its way through; nor the server's own, which can't be reached to tell it; nor a 503,
 * a site that's busy for a few seconds ("Try again").
 */
const TOLD_ELSEWHERE = /^\/(api\/(online|notifications|lists|import\/list|watch|roku\/(hls|play)|live\/direct|manga\/(cover|toonkotsu|mangadot|atsumaru)|catasong\/audio|games\/movie)|friends)(\/|$)/;
const MOST_ANSWERS = 10;
let answersToday = { day: '', sent: 0 };

export function reportAnswer(route: string, response: Response, details: Record<string, unknown>): void {
	if (response.status < 500 || response.status === 503 || TOLD_ELSEWHERE.test(route)) return;
	if (!onlineConnected() || !onlineSwitches().reports) return;
	const today = new Date().toDateString();
	if (answersToday.day !== today) answersToday = { day: today, sent: 0 };
	// (handleError's own report has this title too: one of the two goes out.)
	const title = `Server error: ${route}`.slice(0, 160);
	if (answersToday.sent >= MOST_ANSWERS || Date.now() - (reported.get(`error|${title}`) ?? 0) < REPORT_AGAIN_AFTER) return;
	const said = /json|text\/plain/.test(response.headers.get('content-type') ?? '') ? response.clone().text().catch(() => '') : Promise.resolve('');
	void said.then((text) => {
		// (One at a time here: a storm of the same 5xx sends once and spends one of the day's ten,
		// and nothing at all is spent while reports are off.)
		const day = new Date().toDateString();
		if (answersToday.day !== day) answersToday = { day, sent: 0 };
		if (answersToday.sent >= MOST_ANSWERS) return;
		if (reportProblem('error', title, { ...details, status: response.status, error: text.slice(0, 300) })) answersToday.sent++;
	});
}

/**
 * A user-initiated problem report (e.g. "Report page" in the manga reader). Bypasses the automatic
 * 10-minute dedupe and returns whether the Worker actually accepted it.
 */
export async function sendExplicitReport(kind: string, title: string, details: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
	if (!onlineConnected()) return { ok: false, error: 'Connect Catalog Online in Settings → Online to send reports.' };
	let version = '';
	try {
		version = appVersion();
	} catch {}
	const res = await cloud('/v1/reports', {
		body: { kind, title, body: scrub({ version, at: new Date().toISOString(), details: { ...reportContext.getStore(), ...details } }) },
		timeout: 15_000
	});
	return res.ok ? { ok: true } : { ok: false, error: "Couldn't reach Catalog Online right now." };
}

/* ------------------------------------------------------------ hidden titles (per-profile privacy) */

function hiddenMap(): Record<string, string[]> {
	try {
		const raw = JSON.parse(readSettings().onlineHiddenTitles ?? '{}');
		return raw && typeof raw === 'object' ? raw : {};
	} catch {
		return {};
	}
}

export function hiddenTokensFor(profile: number): string[] {
	return hiddenMap()[String(profile)] ?? [];
}

export function isHiddenFromFriends(profile: number, opts: { title?: string | null; key?: string | null }): boolean {
	const list = hiddenMap()[String(profile)];
	if (!list?.length) return false;
	return hiddenMarks(opts.title, opts.key).some((mark) => list.includes(mark));
}

/** The ids the library has this title under (shown again by name from Home, its id's mark has to go too). */
function keysOfTitle(profile: number, title: string): string[] {
	const rows = (
		profile === 0
			? db.prepare("SELECT source || ':' || source_id AS key FROM entries WHERE lower(title) = lower(?) AND source_id IS NOT NULL").all(title)
			: db.prepare("SELECT source || ':' || source_id AS key FROM profile_titles WHERE profile = ? AND lower(title) = lower(?)").all(profile, title)
	) as { key: string }[];
	return rows.map((row) => row.key);
}

export function setHiddenFromFriends(profile: number, opts: { title?: string | null; key?: string | null }, hidden: boolean): void {
	const map = hiddenMap();
	const set = new Set(map[String(profile)] ?? []);
	const tokens = hiddenMarks(opts.title, opts.key);
	if (!tokens.length) return;
	if (!hidden && !opts.key && opts.title) tokens.push(...keysOfTitle(profile, opts.title.trim()).flatMap((key) => hiddenMarks(null, key)));
	for (const tok of tokens) {
		if (hidden) set.add(tok);
		else set.delete(tok);
	}
	if (set.size) map[String(profile)] = [...set];
	else delete map[String(profile)];
	updateSettings({ onlineHiddenTitles: Object.keys(map).length ? JSON.stringify(map) : undefined });
	// Immediately clear live presence if this title is currently playing, and re-sync seen/activity.
	if (hidden && onlineConnected()) {
		const now = playingNow.get(profile);
		if (!now || (opts.title && now.title.toLowerCase() === opts.title.trim().toLowerCase())) {
			said.delete(profile);
			void cloud('/v1/presence', { method: 'DELETE', profile });
		}
	}
	seenSent.delete(profile);
	activitySent.delete(profile);
	void serialSharing(async () => {
		await shareSeen();
		await shareActivity();
	}).catch(() => {});
	// Out of this profile's public lists too (or back in them).
	void import('./listsOnline').then((m) => m.listsSoon(profile)).catch(() => {});
}

/**
 * "Show friends my library…" turned off (Settings → Online): everything of it at the server is taken back. Asked again at
 * every look (shareSeen) until the server has answered: the computer may be offline just then, and friends would go on
 * seeing the library with the switch off.
 */
let takenBack = false;
async function takeBackShared(): Promise<void> {
	const answers = await Promise.all(
		listProfiles().flatMap(({ id: profile }) => {
			said.delete(profile);
			seenSent.delete(profile);
			activitySent.delete(profile);
			return [
				cloud('/v1/presence', { method: 'DELETE', profile }),
				cloud('/v1/seen', { method: 'PUT', profile, body: { reset: true, add: [] } }),
				cloud('/v1/activity', { method: 'PUT', profile, body: { items: [] } })
			];
		})
	);
	// (Refused, 4xx, is an answer too: asking again wouldn't change it. Nothing came, or a busy server: again.)
	takenBack = answers.every(({ status }) => status >= 200 && status < 500 && status !== 429);
}

/** Its switch was turned on or off: sent, or taken back, at once and one after the other; every share waits its turn so nothing is put back after "take back". */
let sharingTurn: Promise<unknown> = Promise.resolve();
function serialSharing<T>(task: () => Promise<T>): Promise<T> {
	const next = sharingTurn.then(task, task);
	sharingTurn = next.then(
		() => undefined,
		() => undefined
	);
	return next;
}
export function sharingSwitched(): void {
	takenBack = false;
	void serialSharing(async () => {
		await shareSeen();
		await shareActivity();
	}).catch(() => {});
}

/* ------------------------------------------------------------ what's being watched, for friends */

const said = new Map<number, number>();
/** What the player said about the video it has open (the year, and the room it's in), by profile. */
const playingNow = new Map<number, { title: string; year: string; room: string }>();

/**
 * The player says which year's film this is and which watch-together room it's in: the saved
 * place knows neither. Friends get the year (so "Watch it too" opens the right film of two with
 * one name) and, when watching along is allowed here, the room to join.
 */
export function noteWatchingMore(profile: number, more: { title: string; year: string; room: string }): void {
	const before = playingNow.get(profile);
	playingNow.set(profile, more);
	// Something new to say (a room started, say): the next saved place says it at once.
	if (!before || before.title !== more.title || before.room !== more.room) said.delete(profile);
}

/**
 * The player was left (or closed): friends stop seeing this profile as watching straight away.
 * It used to stay up to three minutes after the last saved place, and longer to look at, since the
 * Friends page didn't ask again (owner, 2026-11-15). Watching again says so with its next save.
 */
export function noteStopped(profile: number): void {
	said.delete(profile);
	playingNow.delete(profile);
	syncSoon(profile);
	if (!onlineConnected() || !onlineSwitches().share) return;
	void cloud('/v1/presence', { method: 'DELETE', profile });
}

/** Profiles whose pause already sent their places (a save comes every 10 s while paused). */
const pauseSynced = new Set<number>();

/**
 * The video is paused, or the player is kept out of sight: friends stop seeing this profile as
 * watching (owner, 2026-11-16). Said once (a save comes every 10 s while paused); the year and
 * room are kept, so pressing play says it all again at the next save.
 */
export function notePaused(profile: number): void {
	if (!pauseSynced.has(profile)) {
		pauseSynced.add(profile);
		syncSoon(profile);
	}
	if (!said.has(profile)) return;
	said.delete(profile);
	if (!onlineConnected() || !onlineSwitches().share) return;
	void cloud('/v1/presence', { method: 'DELETE', profile });
}

/** Called as the player saves its place: tells this profile's friends, a minute apart at most. */
export function noteWatching(profile: number, what: { title: string; type: string; season: number; episode: number; poster?: string }): void {
	pauseSynced.delete(profile);
	const switches = onlineSwitches();
	// Invisible or title hidden from friends: friends see nothing playing.
	if (!onlineConnected() || !switches.share || statusOf(profile) === 'invisible') return;
	if (isHiddenFromFriends(profile, { title: what.title })) {
		said.delete(profile);
		void cloud('/v1/presence', { method: 'DELETE', profile });
		return;
	}
	const now = Date.now();
	if (now - (said.get(profile) ?? 0) < 60_000) return;
	said.set(profile, now);
	const more = playingNow.get(profile);
	const same = more && more.title.toLowerCase() === what.title.toLowerCase();
	void cloud('/v1/presence', { method: 'PUT', profile, body: { ...what, year: same ? more.year : '', room: same && switches.along ? more.room : '' } });
}

/* ------------------------------------------------------------ the status beside My profile */

/**
 * What friends see beside a profile's name, like Discord's: online (turns to away by itself after a
 * few minutes unused), away, do not disturb, or invisible (shown as offline, and nothing playing).
 */
export type OnlineStatus = 'online' | 'away' | 'dnd' | 'invisible';
const STATUSES: OnlineStatus[] = ['online', 'away', 'dnd', 'invisible'];

/** Each profile's pick, kept on this computer ({"0":"invisible"}); online when there's none. */
function statusPicks(): Record<string, string> {
	try {
		const kept = JSON.parse(readSettings().onlineStatus ?? '{}');
		return kept && typeof kept === 'object' ? kept : {};
	} catch {
		return {};
	}
}

export function statusOf(profile: number): OnlineStatus {
	const picked = statusPicks()[String(profile)] as OnlineStatus;
	return STATUSES.includes(picked) ? picked : 'online';
}

/** When each profile last told the meeting point it's here. */
const toldHere = new Map<number, number>();

export function setStatus(profile: number, status: OnlineStatus): void {
	const picks = statusPicks();
	if (status === 'online') delete picks[String(profile)];
	else picks[String(profile)] = status;
	updateSettings({ onlineStatus: Object.keys(picks).length ? JSON.stringify(picks) : undefined });
	if (!onlineConnected()) return;
	if (status === 'invisible') said.delete(profile);
	toldHere.set(profile, Date.now());
	void cloud('/v1/status', { method: 'PUT', profile, body: { status } });
}

/**
 * Someone is using Catalog as this profile (any page or the player): friends see them online. Told
 * every two minutes at most. Not while invisible (it was said once, when picked).
 */
export function noteHere(profile: number): void {
	const now = Date.now();
	if (now - (toldHere.get(profile) ?? 0) < 2 * 60_000) return;
	toldHere.set(profile, now);
	if (!onlineConnected()) return;
	const status = statusOf(profile);
	if (status === 'invisible') return;
	void cloud('/v1/status', { method: 'PUT', profile, body: { status } });
}

/** A watched title's key there: the site and its id on it, "tmdb:movie:550" or "anilist:21". */
const SEEN_KEY = /^[a-z]+:[\w:-]+$/;
/** What each profile's list looked like when it was last sent, so an unchanged one isn't sent again. */
const seenSent = new Map<number, string>();

/**
 * Whether the meeting point keeps every status and the Anime category (`seenAll`, 2026-11-17).
 * An older one would count a Want to watch title as watched, so until it says so only watched
 * titles go, as film or show.
 */
export async function serverKeepsAll(): Promise<boolean> {
	return (await onlineServerInfo())?.seenAll === 1;
}

/**
 * Every profile's watched titles, for their friends' "watched this" on a title's page. The owner's
 * come from the library, anyone else's from their own list. Sent whole, and only when changed.
 */
export async function shareSeen(): Promise<void> {
	if (!onlineConnected()) return;
	if (!onlineSwitches().share) return takenBack ? undefined : takeBackShared();
	// Every status (friends can see Want to watch, Watching…) once the server keeps them apart.
	const keepsAll = await serverKeepsAll();
	const which = keepsAll ? '' : `AND status IN ${WATCHED_SQL}`;
	for (const { id: profile } of listProfiles()) {
		const rows = (
			profile === 0
				? db
						.prepare(
							`SELECT e.source, e.source_id AS id, e.title, e.rating, e.year, c.slug AS category, e.poster_url AS poster, e.status
							 FROM entries e LEFT JOIN categories c ON c.id = e.category_id
							 WHERE e.source != 'manual' AND e.source_id IS NOT NULL ${which.replace('status', 'e.status')} ORDER BY e.id LIMIT 6000`
						)
						.all()
				: db
						.prepare(
							`SELECT source, source_id AS id, title, NULL AS rating, year, category, poster_url AS poster, status
							 FROM profile_titles WHERE profile = ? ${which} ORDER BY id LIMIT 6000`
						)
						.all(profile)
		) as { source: string; id: string; title: string; rating: number | null; year: number | null; category: string | null; poster: string | null; status: string }[];
		// (Year, film or show, poster and status too: a friend's library and profile show them.)
		const items = rows
			.filter((r) => !isHiddenFromFriends(profile, { title: r.title, key: `${r.source}:${r.id}` }))
			.map((r) => ({
				key: `${r.source}:${r.id}`,
				title: r.title,
				rating: r.rating,
				year: r.year ? String(r.year) : '',
				type: r.category === 'movies' ? 'movie' : r.category === 'anime' && keepsAll ? 'anime' : r.category ? 'tv' : '',
				poster: ACTIVITY_POSTER.test(r.poster ?? '') ? r.poster : '',
				status: r.status
			}))
			.filter((i) => SEEN_KEY.test(i.key) && i.key.length <= 40);
		const now = JSON.stringify(items);
		// (A profile with nothing watched that never sent anything has nothing to take back either.)
		if (seenSent.get(profile) === now || (!items.length && !seenSent.has(profile) && profile !== 0)) continue;
		let ok = true;
		// (The server writes only what changed. `all`, with the first part, tells it which titles left
		// the list, which it can't tell by itself when the list comes in more than one part.)
		// (At exactly 300 too: the server now treats a 300-item reset as the whole list, but older ones didn't.)
		const all = items.length >= 300 ? items.map((i) => i.key) : undefined;
		for (let at = 0; (at < items.length || at === 0) && ok; at += 300) {
			const body = { reset: at === 0, add: items.slice(at, at + 300), ...(at === 0 && all ? { all } : {}) };
			ok = (await cloud('/v1/seen', { method: 'PUT', profile, body, timeout: 30_000 })).ok;
		}
		if (ok) seenSent.set(profile, now);
	}
}

/* ------------------------------------------------------------ what's been watched lately, for friends' feed */

const activitySent = new Map<number, string>();
/**
 * How many titles watched lately are sent (20 until 2026-12-10): profiles show two rows and Show
 * more (owner: "I dont see any show more tab for watched lately"). The Friends feed still shows 20.
 */
const LATELY_MOST = 48;
/** The list last made per profile, sent or not: your own profile shows it at once. */
const latelyKept = new Map<number, unknown[]>();
export function lastWatchedLately(profile: number): unknown[] | undefined {
	return latelyKept.get(profile);
}
const ACTIVITY_POSTER = /^https:\/\/(image\.tmdb\.org|s4\.anilist\.co)\//;
/** Manga covers come from the manga sites too (the meeting point takes the same ones). */
const MANGA_POSTER = /^https:\/\/(s4\.anilist\.co\/file\/|uploads\.mangadex\.org\/covers\/|cdn\.atsu\.moe\/static\/posters\/|temp\.compsci88\.com\/cover\/|mangadot\.net\/uploads\/)/;

/**
 * Manga's key for friends: "manga:al:<AniList id>", or a short code of its name without one. It opens
 * by its title and year (src/lib/friendLinks.ts `itemHref`); the key only tells two apart.
 */
const mangaKey = (title: string, metadata: number | null) =>
	metadata ? `manga:al:${metadata}` : `manga:t:${createHash('sha1').update(mangaTitleKey(title)).digest('hex').slice(0, 16)}`;

/**
 * Each profile's 20 titles watched most lately, with the rating given, for the feed on friends'
 * Friends page. When: the day it was finished, at the time it was marked when that's the same day
 * (an import of 400 old titles keeps their old dates, so it doesn't fill the feed). Sent when the
 * list changed, with sharing on.
 */
export async function shareActivity(): Promise<void> {
	if (!onlineConnected()) return;
	await shareAppLook().catch(() => {});
	if (!onlineSwitches().share) return;
	// Manga too, once the server knows it (an older one would keep it as a film).
	const takesManga = (await onlineServerInfo())?.mangaLately === 1;
	for (const { id: profile } of listProfiles()) {
		// `watched`: when it was finished (entries.watched_at; profiles' titles: their last change, they have no ratings).
		type Row = { source: string; id: string; title: string; year: number | null; category: string | null; poster: string | null; rating: number | null; finished: string | null; watched: string | null };
		const rows = (
			profile === 0
				? db
						.prepare(
							`SELECT e.source, e.source_id AS id, e.title, e.year, c.slug AS category, e.poster_url AS poster, e.rating, e.finished_on AS finished, e.watched_at AS watched
							 FROM entries e LEFT JOIN categories c ON c.id = e.category_id
							 WHERE e.source IN ('tmdb', 'anilist') AND e.source_id IS NOT NULL AND e.status IN ${WATCHED_SQL}
							   AND (e.watched_at IS NOT NULL OR e.finished_on IS NOT NULL)
							 ORDER BY COALESCE(e.watched_at, e.finished_on || 'T12:00:00Z') DESC LIMIT ${LATELY_MOST}`
						)
						.all()
				: db
						.prepare(
							`SELECT source, source_id AS id, title, year, category, poster_url AS poster, NULL AS rating, NULL AS finished, updated_at AS watched
							 FROM profile_titles WHERE profile = ? AND source IN ('tmdb', 'anilist') AND status IN ${WATCHED_SQL}
							 ORDER BY updated_at DESC LIMIT ${LATELY_MOST}`
						)
						.all(profile)
		) as Row[];
		type Item = { key: string; title: string; year: number | string; type: string; poster: string; rating: number | null; at: number; season?: number; episode?: number; fromSeason?: number; fromEpisode?: number };
		const toItem = (r: Row): Item => {
			const marked = r.watched ? Date.parse(/[zZ]$/.test(r.watched) ? r.watched : `${r.watched.replace(' ', 'T')}Z`) || 0 : 0;
			const day = r.finished && /^\d{4}-\d{2}-\d{2}$/.test(r.finished) ? r.finished : '';
			// A rating changed later never moves it: no stamp (finished before the stamp existed) means its finished day.
			// (Its day here, not London's: anything finished in the evening counted as 4 that morning, below what was watched before it.)
			const at = day && (!marked || localDay(marked) !== day) ? Date.parse(`${day}T12:00:00`) : marked;
			return {
				key: `${r.source}:${r.id}`,
				title: r.title,
				year: r.year ?? '',
				type: watchTypeOf({ categorySlug: r.category, sourceId: r.id }),
				poster: ACTIVITY_POSTER.test(r.poster ?? '') ? (r.poster ?? '') : '',
				rating: r.rating,
				at
			};
		};
		const lately = rows.filter((r) => !isHiddenFromFriends(profile, { title: r.title, key: `${r.source}:${r.id}` })).map(toItem);
		// Shows and anime: the episode watched last, and when (owner, 2026-11-15: "it should show the
		// episode they watched instead of just showing the entire anime"). An episode counts once
		// most of it is watched; a show still being watched comes in this way too.
		const episodes = db
			.prepare(
				`SELECT title, season, episode, updated_at AS updated, tmdb_id AS tmdbId FROM watch_progress
				 WHERE profile = ? AND type = 'tv' AND episode > 0 AND duration > 0 AND CAST("current_time" AS REAL) >= duration * 0.8
				 ORDER BY updated_at DESC LIMIT 300`
			)
			.all(profile) as { title: string; season: number; episode: number; updated: string; tmdbId: number }[];
		// Its show, by TMDB's number, else by name: with the year too, when the player's label has one
		// because two share that name ("The Office (2005)"). By the label as it was, those never came in.
		const showOf = db.prepare(
			`SELECT * FROM (${
				profile === 0
					? `SELECT e.source, e.source_id AS id, e.title, e.year, c.slug AS category, e.poster_url AS poster, e.rating, NULL AS finished, NULL AS watched, 0 AS profile
						FROM entries e LEFT JOIN categories c ON c.id = e.category_id`
					: `SELECT source, source_id AS id, title, year, category, poster_url AS poster, NULL AS rating, NULL AS finished, NULL AS watched, profile FROM profile_titles`
			}) WHERE profile = :profile AND source IN ('tmdb', 'anilist') AND id IS NOT NULL AND id NOT LIKE 'movie:%' AND COALESCE(category, '') != 'movies'
				AND (source = 'tmdb' AND id = :tmdb OR lower(title) = lower(:title) AND (:year = '' OR year = :year))
			 ORDER BY source = 'tmdb' AND id = :tmdb DESC LIMIT 1`
		);
		// Group completed episodes per show (newest first) so binge-watching multiple episodes in
		// one session (within 4 hours between episodes) shows as a range (e.g. S1E1–E4).
		const BINGE_GAP = 4 * 3_600_000;
		const byShow = new Map<string, { title: string; tmdbId: number; season: number; episode: number; at: number }[]>();
		for (const ep of episodes) {
			if (isHiddenFromFriends(profile, { title: ep.title })) continue;
			const name = ep.title.toLowerCase();
			let list = byShow.get(name);
			if (!list) {
				if (byShow.size >= LATELY_MOST) continue;
				list = [];
				byShow.set(name, list);
			}
			const at = Date.parse(`${ep.updated.replace(' ', 'T')}Z`) || 0;
			list.push({ title: ep.title, tmdbId: ep.tmdbId, season: ep.season, episode: ep.episode, at });
		}
		for (const list of byShow.values()) {
			const latest = list[0];
			const { title, year } = releaseParts(latest.title);
			const show = showOf.get({ profile, title, year, tmdb: `tv:${latest.tmdbId}` }) as Row | undefined;
			if (!show || isHiddenFromFriends(profile, { title: show.title, key: `${show.source}:${show.id}` })) continue;
			let item = lately.find((one) => one.key === `${show.source}:${show.id}`);
			if (!item) {
				item = toItem(show);
				lately.push(item);
			}
			const session = [latest];
			let prevAt = latest.at;
			for (let i = 1; i < list.length; i++) {
				if (prevAt - list[i].at > BINGE_GAP) break;
				session.push(list[i]);
				prevAt = list[i].at;
			}
			session.sort((a, b) => a.season - b.season || a.episode - b.episode);
			const first = session[0];
			const last = session[session.length - 1];
			item.season = last.season;
			item.episode = last.episode;
			if (first.season !== last.season || first.episode !== last.episode) {
				item.fromSeason = first.season;
				item.fromEpisode = first.episode;
			}
			if (latest.at > item.at) item.at = latest.at;
		}
		// Manga: the chapter finished last, and when (owner, 2026-12-11: none ever showed).
		const read: Item[] = mangaReadLately(profile, LATELY_MOST * 2)
			.filter((m) => !isHiddenFromFriends(profile, { title: m.title, key: m.metadata ? `anilist:${m.metadata}` : undefined }))
			.map((m) => ({
				key: mangaKey(m.title, m.metadata),
				title: m.title,
				year: m.year ?? '',
				type: 'manga',
				poster: MANGA_POSTER.test(m.cover ?? '') ? (m.cover ?? '') : '',
				rating: null,
				at: m.at,
				...(m.chapter ? { season: 0, episode: m.chapter } : {}),
				...(m.fromChapter && m.fromChapter !== m.chapter ? { fromSeason: 0, fromEpisode: m.fromChapter } : {})
			}));
		// (Two names of one series share its AniList id: the newer stays.)
		const readKeys = new Set<string>();
		const items = [...lately, ...read.filter((i) => !readKeys.has(i.key) && readKeys.add(i.key))]
			.filter((i) => SEEN_KEY.test(i.key) && i.key.length <= 40 && i.at > 0)
			.sort((a, b) => b.at - a.at)
			.slice(0, LATELY_MOST);
		latelyKept.set(profile, items);
		// The profile's extra numbers (12 months, top genre, decade, average rating): the main library only.
		const stats = profile === 0 ? libraryStats((title, key) => isHiddenFromFriends(profile, { title, key })) : undefined;
		const sending = takesManga ? items : items.filter((i) => i.type !== 'manga');
		const now = JSON.stringify({ items: sending, stats });
		if (activitySent.get(profile) === now || (!sending.length && !activitySent.has(profile) && profile !== 0)) continue;
		const answer = await cloud('/v1/activity', { method: 'PUT', profile, body: { items: sending, ...(stats ? { stats } : {}) }, timeout: 20_000 });
		if (answer.ok) activitySent.set(profile, now);
	}
}

/**
 * Whether a profile lets friends try its look (Settings → Online, or Edit profile). Off: friends get
 * `{ closed: true }` instead of the look, and their Catalog hides Try their look (owner, 2026-12-11).
 */
export function lookShared(profile: number): boolean {
	return (getOrderCache(`look-private|${profile}`)?.value as { off?: boolean } | undefined)?.off !== true;
}
export function setLookShared(profile: number, on: boolean): void {
	saveOrderCache(`look-private|${profile}`, { off: !on }, Date.now());
	lookSent.delete(profile);
	void shareAppLook().catch(() => {});
}

/**
 * This computer's look as friends get it, for one account: theme, highlight color, custom theme,
 * Personalization, and (since 2026-12-10) the logo and the background picture. A picture goes
 * with the number the meeting point gave it for that account (uploadLookPicture); one not sent
 * up yet is left out, so friends see Catalog's logo or no background until it is.
 */
function appLookOf(s: Settings, account: string, profile?: number) {
	if (profile !== undefined && !lookShared(profile)) return { closed: true as const };
	const sent = sentLookPictures(s);
	const background = backgroundFrom(s);
	const backgroundRev = background && sent.background?.file === background.image ? (sent.background.revs[account] ?? 0) : 0;
	const logo = logoFrom(s);
	const logoRev = logo.kind === 'picture' && sent.logo?.file === logo.image ? (sent.logo.revs[account] ?? 0) : 0;
	return {
		...(s.theme ? { theme: s.theme } : {}),
		accent: /^#[0-9a-f]{6}$/i.test(s.accentColor ?? '') ? s.accentColor : DEFAULT_ACCENT,
		...(s.theme === 'custom' ? { customTheme: readCustomTheme(s.customTheme) } : {}),
		look: shareLook(readLook(s.look)),
		titleBar: s.titleBar !== '0',
		...(s.titleBarColor && /^#[0-9a-f]{6}$/i.test(s.titleBarColor) ? { titleBarColor: s.titleBarColor.toLowerCase() } : {}),
		...(background && backgroundRev ? { background: { rev: backgroundRev, dim: background.dim, blur: background.blur, fit: background.fit } } : {}),
		logo: { kind: logo.kind, words: logo.kind === 'words' ? logo.words : '', dot: logo.dot, size: logo.size, x: logo.x, y: logo.y, ...(logoRev ? { rev: logoRev } : {}) }
	};
}

/** The look a profile save carries (the page doesn't know the pictures' numbers): null when not online. */
export async function appLookFor(profile: number): Promise<ReturnType<typeof appLookOf> | null> {
	const me = await myAccount(profile);
	return me ? appLookOf(readSettings(), me.id, profile) : null;
}

/** After a profile save that carried `appLookFor`: nothing more to send for it. */
export function lookSaved(profile: number, appLook: unknown): void {
	lookSent.set(profile, JSON.stringify(appLook));
}

/**
 * A smaller copy of the background or picture logo (made by the page, src/lib/lookPictures.ts
 * shrinkForSharing) goes up for each profile's account, then the look is sent again with its
 * number. `file` must still be the picture in use, so a copy that took a while never undoes a
 * newer pick.
 */
const lookUploading = new Set<LookPictureKind>();
export async function uploadLookPicture(kind: LookPictureKind, file: string, image: string): Promise<boolean> {
	if (!onlineConnected() || image.length > LOOK_PICTURE_MOST || !LOOK_PICTURE_DATA.test(image)) return false;
	if (!file || ownLookPictureFile(kind) !== file || lookUploading.has(kind)) return false;
	lookUploading.add(kind);
	try {
		const revs: Record<string, number> = {};
		for (const { id: profile } of listProfiles()) {
			const me = await myAccount(profile);
			if (!me || revs[me.id]) continue;
			const answer = await cloud<{ rev?: number }>(`/v1/look-picture/${kind}`, { method: 'PUT', profile, body: { image }, timeout: 30_000 });
			if (answer.ok && typeof answer.data?.rev === 'number') revs[me.id] = answer.data.rev;
		}
		// (Nothing went up, e.g. a meeting point from before 4.15: the page tries again next time.)
		if (!Object.keys(revs).length || ownLookPictureFile(kind) !== file) return false;
		const sent = sentLookPictures();
		sent[kind] = { file, revs };
		saveSentLookPictures(sent);
		lookSent.clear();
		void shareAppLook().catch(() => {});
		return true;
	} finally {
		lookUploading.delete(kind);
	}
}

/** A picture taken away (background removed, logo no longer a picture): its copy goes from the meeting point too. */
async function dropUnusedLookPictures(): Promise<void> {
	const sent = sentLookPictures();
	let changed = false;
	for (const kind of LOOK_PICTURE_KINDS) {
		const one = sent[kind];
		// (A new picture in its place just goes up over it.)
		if (!one || ownLookPictureFile(kind)) continue;
		let left = false;
		for (const { id: profile } of listProfiles()) {
			const me = await myAccount(profile);
			if (!me || !one.revs[me.id]) continue;
			const answer = await cloud(`/v1/look-picture/${kind}`, { method: 'PUT', profile, body: { image: '' } });
			if (answer.ok) delete one.revs[me.id];
			else left = true;
		}
		if (!left) delete sent[kind];
		changed = true;
	}
	if (changed) saveSentLookPictures(sent);
}

/**
 * This computer's look for friends' "Try their look". It went up only with a profile save, so a
 * friend who never saved their profile again showed only their profile color, and a theme changed
 * later stayed old. Now: when it differs from the profile's saved one, the profile is read back and
 * saved with only the look changed.
 */
const lookSent = new Map<number, string>();
async function shareAppLook(): Promise<void> {
	const s = readSettings();
	await dropUnusedLookPictures().catch(() => {});
	for (const { id: profile } of listProfiles()) {
		const me = await myAccount(profile);
		if (!me) continue;
		const appLook = appLookOf(s, me.id, profile);
		const want = JSON.stringify(appLook);
		if (lookSent.get(profile) === want) continue;
		const mine = await cloud<{ bio?: string; favorites?: unknown[]; color?: string; nameStyle?: Record<string, unknown> | null }>(`/v1/people/${me.id}/profile`, { profile });
		if (!mine.ok || !mine.data) continue;
		const style = mine.data.nameStyle ?? {};
		if (JSON.stringify(style.appLook ?? null) !== want) {
			const answer = await cloud('/v1/profile', {
				method: 'PUT',
				profile,
				body: { bio: mine.data.bio ?? '', favorites: mine.data.favorites ?? [], color: mine.data.color ?? '', nameStyle: { ...style, appLook } }
			});
			if (!answer.ok) continue;
		}
		lookSent.set(profile, want);
	}
}

/**
 * The last answers about friends, per profile, so the Friends page shows them the moment it
 * opens (it was blank for a second while the meeting point was asked), then asks again.
 */
const friendsKept = new Map<number, { friends?: unknown; activity?: unknown; friendsAt?: number }>();
export function keepFriendsAnswer(profile: number, what: 'friends' | 'activity', data: unknown): void {
	friendsKept.set(profile, { ...friendsKept.get(profile), [what]: data, ...(what === 'friends' ? { friendsAt: Date.now() } : {}) });
}
/**
 * "Watching now" is only shown from a kept answer of the last 2 minutes: an older one showed a
 * friend watching what they'd watched 12 hours before, for a moment (owner, 2026-11-18). Names
 * and pictures still show at once; the fresh answer brings who's watching.
 */
const WATCHING_KEPT_FOR = 2 * 60_000;
export function friendsSnapshot(profile: number): { friends: unknown; activity: unknown } {
	const kept = friendsKept.get(profile);
	let friends = kept?.friends ?? null;
	const answer = friends as { friends?: { watching?: unknown }[] } | null;
	if (answer && Array.isArray(answer.friends) && Date.now() - (kept?.friendsAt ?? 0) > WATCHING_KEPT_FOR) {
		friends = { ...answer, friends: answer.friends.map((friend) => ({ ...friend, watching: null })) };
	}
	return { friends, activity: kept?.activity ?? null };
}

/** When each profile's friends were last asked for, just for their number. */
const friendCountAsked = new Map<number, number>();
/**
 * How many friends a profile has online, for the Friends tab's number (owner, 2026-11-25): from the
 * last answer kept, asked for in the background when there's none or it's over 10 minutes old.
 * Null until it's known.
 */
export function friendCountOf(profile: number): number | null {
	const kept = friendsKept.get(profile);
	const now = Date.now();
	const stale = now - (kept?.friendsAt ?? 0) > 10 * 60_000;
	if (stale && onlineConnected() && now - (friendCountAsked.get(profile) ?? 0) > 10 * 60_000) {
		friendCountAsked.set(profile, now);
		void cloud('/v1/friends', { profile }).then((answer) => {
			if (answer.ok && answer.data) keepFriendsAnswer(profile, 'friends', answer.data);
		});
	}
	const list = (kept?.friends as { friends?: unknown[] } | undefined)?.friends;
	return Array.isArray(list) ? list.length : null;
}

/**
 * Each profile page's last answer (src/routes/friends/[id]/+page.server.ts), so it opens at once
 * and the fresh one follows: opening My profile waited ~0.2 s on the meeting point every time and
 * showed the loading bar (owner, 2026-11-19). Forgotten whenever this profile changes something
 * there (the page's own saves), so an edit never shows the old one first.
 */
const profilesKept = new Map<string, { profile: unknown; at: number }>();
const PROFILE_KEPT_FOR = 60 * 60_000;
export function keepProfileAnswer(profile: number, id: string, answer: unknown): void {
	profilesKept.set(`${profile}|${id}`, { profile: answer, at: Date.now() });
	if (profilesKept.size > 40) profilesKept.delete(profilesKept.keys().next().value!);
}
export function keptProfileAnswer<T extends { watching?: unknown }>(profile: number, id: string): T | null {
	const kept = profilesKept.get(`${profile}|${id}`);
	if (!kept || Date.now() - kept.at > PROFILE_KEPT_FOR) return null;
	const answer = kept.profile as T;
	// (The same 2 minutes as the Friends page: an old "watching" isn't shown.)
	return Date.now() - kept.at > WATCHING_KEPT_FOR ? { ...answer, watching: null } : answer;
}
export function forgetProfileAnswers(profile: number, id?: string): void {
	const prefix = id ? `${profile}|${id}` : `${profile}|`;
	for (const key of [...profilesKept.keys()]) if (id ? key === prefix : key.startsWith(prefix)) profilesKept.delete(key);
}

/**
 * Who each profile is online (id, name, picture), remembered from any answer that said so, for the
 * My profile button in the library's top bar and the sidebar (src/lib/MyProfileButton.svelte).
 */
export type Me = { id: string; name: string; avatar: number };
const meKept = new Map<number, Me>();
export function forgetOnlineAccount(profile: number): void {
	meKept.delete(profile);
	meAsked.delete(profile);
	friendsKept.delete(profile);
	friendCountAsked.delete(profile);
	latelyKept.delete(profile);
	forgetProfileAnswers(profile);
	forgetSyncPlaces(profile);
}

export function keepMe(profile: number, account: unknown): void {
	const a = account as Partial<Me> | null;
	if (!(a && typeof a.id === 'string' && /^[A-Z0-9]{16}$/.test(a.id))) return;
	const next: Me = { id: a.id, name: String(a.name ?? ''), avatar: Number(a.avatar ?? 0) || 0 };
	const before = meKept.get(profile);
	if (before && before.id !== next.id) {
		// This profile is now someone else online (another Google account, or linked anew): nothing kept
		// or already sent for the old account may count as the new one's. Start over and send it all.
		forgetOnlineAccount(profile);
		seenSent.delete(profile);
		activitySent.delete(profile);
		lookSent.delete(profile);
		said.delete(profile);
		toldHere.delete(profile);
		playingNow.delete(profile);
		pauseSynced.delete(profile);
		lastSync.delete(profile);
		void serialSharing(async () => {
			await shareSeen();
			await shareActivity();
		}).catch(() => {});
		void shareAppLook().catch(() => {});
		void import('./listsOnline').then((m) => m.listsSoon(profile, 300)).catch(() => {});
	}
	meKept.set(profile, next);
}
export const keptMe = (profile: number): Me | null => (onlineConnected() ? (meKept.get(profile) ?? null) : null);

/** Who this profile is online, asking the meeting point when it isn't known yet. */
export async function myAccount(profile: number): Promise<Me | null> {
	const kept = keptMe(profile);
	if (kept || !onlineConnected()) return kept;
	const hello = await cloud<{ account: Me }>('/v1/hello', { profile, body: {} });
	keepMe(profile, hello.data?.account);
	return keptMe(profile);
}

/** Pages ask for it in the background (at most once a minute a profile, so a server that's down isn't asked on every page). */
const meAsked = new Map<number, number>();
export function warmMe(profile: number): void {
	if (keptMe(profile) || !onlineConnected() || Date.now() - (meAsked.get(profile) ?? 0) < 60_000) return;
	meAsked.set(profile, Date.now());
	void myAccount(profile).catch(() => {});
}

/* ------------------------------------------------------------ progress in step between computers */

type SyncState = Record<string, { pushed: string; rev: number }>;

function syncState(): SyncState {
	try {
		return JSON.parse(readSettings().onlineSyncState ?? '{}') as SyncState;
	} catch {
		return {};
	}
}

/** `again`: being watched another time (1), its old place kept until it plays (watch_progress in db/index.ts). */
type ProgressRow = { title: string; type: string; season: number; episode: number; place: number; duration: number; again: number; poster: string; updated: string; tmdbId: number; year: string };
type SentPlace = { t?: number; d?: number; p?: string; i?: number; y?: string; a?: 1 };
const sentPlace = (row: ProgressRow): SentPlace => ({ t: row.place, d: row.duration, p: row.poster ?? '', i: row.tmdbId, y: row.year, ...(row.again ? { a: 1 as const } : {}) });

const syncing = new Set<number>();
/** When each profile's last sync finished, and what it did (Settings → Online shows it). */
export const lastSync = new Map<number, { at: number; sent: number; got: number; error: string }>();

/**
 * One profile's watch progress, both ways. Sent: every place saved here since the last time.
 * Taken: every place saved on the person's other computers since, where it's newer than the one
 * here. Nothing is ever deleted by this, here or there.
 */
export async function syncNow(profile: number): Promise<{ sent: number; got: number; error: string }> {
	if (!onlineConnected() || !syncProfiles().includes(profile)) return { sent: 0, got: 0, error: 'Sync is off' };
	if (syncing.has(profile)) return { sent: 0, got: 0, error: '' };
	syncing.add(profile);
	const done = (sent: number, got: number, error: string) => {
		lastSync.set(profile, { at: Date.now(), sent, got, error });
		return { sent, got, error };
	};
	try {
		const state = syncState()[String(profile)] ?? { pushed: '', rev: 0 };
		// Out: what changed here since last time (oldest first, so a part that fails is asked again). All of
		// it: cut off at 2,000, the rest of a season ticked in the same second was never looked at again.
		const changed = db
			.prepare(
				`SELECT title, type, season, episode, CAST("current_time" AS REAL) AS place, duration, again, poster_url AS poster, updated_at AS updated, tmdb_id AS tmdbId, release_year AS year
				 FROM watch_progress WHERE profile = ? AND updated_at > ? ORDER BY updated_at`
			)
			.all(profile, state.pushed) as ProgressRow[];
		let sent = 0;
		let pushed = state.pushed;
		for (let at = 0; at < changed.length; at += 300) {
			const part = changed.slice(at, at + 300);
			const answer = await cloud('/v1/sync', {
				method: 'PUT',
				profile,
				timeout: 30_000,
				body: {
					rows: part.map((r) => ({
						kind: 'progress',
						key: `${r.title}|${r.type}|${r.season}|${r.episode}`,
						value: sentPlace(r),
						updated: Date.parse(`${r.updated.replace(' ', 'T')}Z`)
					}))
				}
			});
			if (!answer.ok) {
				// What did go isn't sent again: up to the last moment that went whole.
				const last = part[0].updated;
				const whole = changed.slice(0, at).filter((r) => r.updated < last).at(-1)?.updated;
				if (whole) {
					const all = syncState();
					all[String(profile)] = { ...state, pushed: whole };
					updateSettings({ onlineSyncState: JSON.stringify(all) });
				}
				return done(sent, 0, answer.error);
			}
			sent += part.length;
			pushed = part[part.length - 1].updated;
		}
		// In: what changed on the person's other computers.
		let rev = state.rev;
		let got = 0;
		const take = db.prepare(
			`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, sub_url, sub_delay, sub_file_name, poster_url, share_key, fid, updated_at, tmdb_id, release_year, again)
			 VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, '', ?, '', 0, ?, ?, ?, ?)
			 ON CONFLICT (profile, title, type, season, episode) DO UPDATE SET
				"current_time" = excluded."current_time",
				duration = excluded.duration,
				poster_url = CASE WHEN excluded.poster_url != '' THEN excluded.poster_url ELSE watch_progress.poster_url END,
				tmdb_id = COALESCE(NULLIF(watch_progress.tmdb_id, 0), excluded.tmdb_id),
				release_year = COALESCE(NULLIF(watch_progress.release_year, ''), excluded.release_year),
				again = excluded.again,
				updated_at = excluded.updated_at
			 WHERE excluded.updated_at > watch_progress.updated_at`
		);
		// A show's episode: the place here, to keep the one that counts.
		const mine = db.prepare(
			`SELECT CAST("current_time" AS REAL) AS place, duration, again, poster_url AS poster, updated_at AS updated, tmdb_id AS tmdbId, release_year AS year
			 FROM watch_progress WHERE profile = ? AND title = ? AND type = 'tv' AND season = ? AND episode = ?`
		);
		const takeTheirs = db.prepare(
			`UPDATE watch_progress SET "current_time" = ?, duration = ?, again = ?, updated_at = MAX(updated_at, ?),
				poster_url = CASE WHEN ? != '' THEN ? ELSE poster_url END
			 WHERE profile = ? AND title = ? AND type = 'tv' AND season = ? AND episode = ?`
		);
		const stamp = db.prepare(`UPDATE watch_progress SET updated_at = ? WHERE profile = ? AND title = ? AND type = 'tv' AND season = ? AND episode = ?`);
		const takeIdentity = db.prepare(`UPDATE watch_progress SET tmdb_id = COALESCE(NULLIF(tmdb_id, 0), ?), release_year = COALESCE(NULLIF(release_year, ''), ?)
			WHERE profile = ? AND title = ? AND type = ? AND season = ? AND episode = ? AND (tmdb_id = 0 OR release_year = '')`);
		/** Episodes where this computer's place counts: sent back out at once, so the others get it too. */
		const sendBack: { kind: string; key: string; value: SentPlace; updated: number }[] = [];
		const asTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
		for (let round = 0; round < 20; round++) {
			type Row = { kind: string; key: string; value: SentPlace; updated: number };
			const answer = await cloud<{ rows: Row[]; rev: number; more: boolean }>(`/v1/sync?since=${rev}`, { profile, timeout: 30_000 });
			if (!answer.ok || !answer.data) return done(sent, got, answer.error);
			for (const row of answer.data.rows) {
				// Their own lists come along here (listsOnline.ts sends them).
				if (row.kind === 'list' && takeListRow(profile, row)) got++;
				if (row.kind !== 'progress') continue;
				const [title, type, season, episode] = row.key.split('|');
				const place = Number(row.value?.t);
				const duration = Number(row.value?.d);
				if (!title || !Number.isFinite(place) || !Number.isFinite(duration)) continue;
				const when = asTime(row.updated);
				const again = row.value?.a === 1 ? 1 : 0;
				const poster = /^https:\/\/image\.tmdb\.org\//.test(row.value?.p ?? '') ? row.value.p! : '';
				const s = Number(season) || 0;
				const e = Number(episode) || 0;
				const id = Number(row.value?.i);
				const tmdbId = Number.isSafeInteger(id) && id > 0 ? id : 0;
				const year = /^\d{4}$/.test(row.value?.y ?? '') ? row.value.y! : '';
				const kind = type === 'tv' ? 'tv' : 'movie';
				if (tmdbId || year) takeIdentity.run(tmdbId, year, profile, title, kind, s, e);
				// A show's episode, half of it watched here and half there, ends at the same place on both (whichPlace).
				// Films: the one saved last.
				const here = type === 'tv' ? (mine.get(profile, title, s, e) as ProgressRow | undefined) : undefined;
				if (here) {
					const counts = whichPlace(here, { place, duration, again, updated: when });
					if (counts === 'theirs') {
						takeTheirs.run(place, duration, again || (place < duration * 0.9 ? here.again : 0), when, poster, poster, profile, title, s, e);
						got++;
					} else if (counts === 'ours') {
						// Saved before the one there: this one goes back out, a second later than theirs.
						const theirs = row.updated + 1000;
						if (Date.parse(`${here.updated.replace(' ', 'T')}Z`) < theirs) stamp.run(asTime(theirs), profile, title, s, e);
						sendBack.push({ kind: 'progress', key: row.key, value: sentPlace(here), updated: Math.max(theirs, Date.parse(`${here.updated.replace(' ', 'T')}Z`) || 0) });
					}
					continue;
				}
				const result = take.run(profile, title, kind, s, e, place, duration, poster, when, tmdbId, year, again);
				if (result.changes) got++;
			}
			rev = answer.data.rev;
			if (!answer.data.more) break;
		}
		for (let at = 0; at < sendBack.length; at += 300) {
			const answer = await cloud('/v1/sync', { method: 'PUT', profile, timeout: 30_000, body: { rows: sendBack.slice(at, at + 300) } });
			if (!answer.ok) break;
			sent += Math.min(300, sendBack.length - at);
		}
		// (What was just taken is as old as it was there, so it isn't sent back as news.)
		const all = syncState();
		all[String(profile)] = { pushed, rev };
		updateSettings({ onlineSyncState: JSON.stringify(all) });
		return done(sent, got, '');
	} catch (error) {
		return done(0, 0, String(error));
	} finally {
		syncing.delete(profile);
	}
}

/**
 * This profile is now another person online (a code from their computer, or signed out): where
 * both syncs had got to was counted in the old account's rows (each account counts its own), so
 * the new account's older rows were never taken. A TV profile joined to another house's PC by code got
 * none of its library or places (2026-11-29). Both start over: everything is taken and sent once.
 */
export function forgetSyncPlaces(profile: number): void {
	for (const key of ['onlineSyncState', 'onlineLibraryState', 'onlineListState'] as const) {
		try {
			const all = JSON.parse(readSettings()[key] ?? '{}') as Record<string, unknown>;
			if (!(String(profile) in all)) continue;
			delete all[String(profile)];
			updateSettings({ [key]: Object.keys(all).length ? JSON.stringify(all) : undefined });
		} catch {}
	}
	lastSync.delete(profile);
	void import('./listsOnline').then((m) => m.listsSoon(profile, 3000)).catch(() => {});
}

/**
 * The player stopped or paused: this profile's places go out in a few seconds, not at the next
 * two-minute round (friend, 2026-11-18: watched Teacup to E6 on the PC, the MacBook was back at E3:
 * a computer shut or put to sleep soon after watching never sent the last episodes).
 */
const syncTimers = new Map<number, ReturnType<typeof setTimeout>>();
export function syncSoon(profile: number, after = 5000): void {
	if (!onlineConnected() || !syncProfiles().includes(profile)) return;
	clearTimeout(syncTimers.get(profile));
	const timer = setTimeout(() => {
		syncTimers.delete(profile);
		void syncNow(profile);
	}, after);
	timer.unref?.();
	syncTimers.set(profile, timer);
}

/**
 * Before the player picks where a show was left: the other computers' places brought in first
 * (at most 4 s waited), unless a sync finished in the last minute. A computer just opened or woken
 * showed the episode it knew of before.
 */
export async function freshenProgress(profile: number): Promise<void> {
	if (!onlineConnected() || !syncProfiles().includes(profile)) return;
	if (Date.now() - (lastSync.get(profile)?.at ?? 0) < 60_000) return;
	await Promise.race([syncNow(profile).catch(() => {}), new Promise((done) => setTimeout(done, 4000))]);
}

/* ------------------------------------------------------------ work shared between houses */

/** Something another house worked out (intro and credit times, say), or null. */
export async function sharedGet<T>(kind: 'skips', key: string): Promise<T | null> {
	if (!onlineConnected() || !onlineSwitches().shared) return null;
	const answer = await cloud<{ value: T | null }>(`/v1/shared/${kind}?key=${encodeURIComponent(key)}`, { timeout: 6000 });
	return answer.data?.value ?? null;
}

/** Something this house worked out, for the others. */
export function sharedPut(kind: 'skips', key: string, value: unknown): void {
	if (!onlineConnected() || !onlineSwitches().shared) return;
	void cloud(`/v1/shared/${kind}`, { method: 'PUT', body: { key, value } });
}

/* ------------------------------------------------------------ a TV finding this computer by a code */

/** This computer's addresses on the home network, as a TV would type them. */
function homeAddresses(port: string): string[] {
	const found: string[] = [];
	for (const list of Object.values(networkInterfaces())) {
		for (const one of list ?? []) if (one.family === 'IPv4' && !one.internal) found.push(one.address);
	}
	// A home router's addresses first, then the rest (virtual adapters), Tailscale's 100.x last:
	// the TV tries them in this order.
	const rank = (address: string) => (address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : address.startsWith('100.') ? 3 : 2);
	return found
		.sort((a, b) => rank(a) - rank(b))
		.slice(0, 6)
		.map((address) => `http://${address}:${port}`);
}

let pairing: { code: string; until: number } | null = null;

/** A six-digit code a TV can type instead of this computer's address (good for 15 minutes; the same one until then). */
export async function pairingCode(port: string): Promise<{ code: string; minutes: number } | null> {
	if (!onlineConnected()) return null;
	if (pairing && pairing.until - Date.now() > 3 * 60_000) return { code: pairing.code, minutes: Math.round((pairing.until - Date.now()) / 60_000) };
	const answer = await cloud<{ code: string; minutes: number }>('/v1/pair', { method: 'PUT', body: { name: houseName(), addresses: homeAddresses(port) } });
	if (!answer.ok || !answer.data) return null;
	pairing = { code: answer.data.code, until: Date.now() + answer.data.minutes * 60_000 };
	return answer.data;
}

/* ------------------------------------------------------------ in the background */

/* ------------------------------------------------------------ asking less when nobody's using it */

/**
 * Syncing every 2 minutes is only worth it while someone is using this Catalog (owner, 2026-11-15:
 * "ask less often"; measured that day, the two syncs were 14% of everything the server was asked,
 * mostly from computers nobody was at). In use = any page or player request in the last 15
 * minutes (src/hooks.server.ts). Otherwise a round every 20 minutes, and one at once when someone
 * comes back, so another computer's places show up when they're wanted.
 */
const IN_USE_FOR = 15 * 60 * 1000;
const IDLE_EVERY = 20 * 60 * 1000;
let lastUse = Date.now();
const backListeners: (() => void)[] = [];

export function noteInUse(): void {
	const wasIdle = Date.now() - lastUse > IN_USE_FOR;
	lastUse = Date.now();
	if (wasIdle) for (const run of backListeners) run();
}
export const inUse = () => Date.now() - lastUse < IN_USE_FOR;

/**
 * Runs `round` every 2 minutes while in use, every 20 when not, and right away when someone comes
 * back after a quiet spell. Used by the progress sync here and the library sync (librarySync.ts).
 */
export function everyRound(round: () => void, firstAfter: number): void {
	let lastRound = 0;
	const go = () => {
		lastRound = Date.now();
		round();
	};
	setTimeout(go, firstAfter).unref?.();
	setInterval(() => {
		if (inUse() || Date.now() - lastRound >= IDLE_EVERY - 5000) go();
	}, 2 * 60 * 1000).unref?.();
	backListeners.push(() => {
		if (Date.now() - lastRound > 60_000) go();
	});
}

/**
 * Runs `round` every `every` ms while in use and not at all when not, and right away when someone
 * comes back and it's due. For looking things up ahead (Live TV), which nobody needs meanwhile.
 */
export function whileInUse(round: () => void, every: number, firstAfter: number): void {
	let lastRound = 0;
	const go = () => {
		lastRound = Date.now();
		round();
	};
	setTimeout(go, firstAfter).unref?.();
	setInterval(() => {
		if (inUse()) go();
	}, every).unref?.();
	backListeners.push(() => {
		if (Date.now() - lastRound >= every) go();
	});
}

let started = false;

/** How the library looked at the last look (its newest change and size), and whether a send is under way. */
let libraryMark = '';
let sharingNow = false;

/** Shares what's watched (and the feed) when the library changed since the last look: a quick local check. */
async function shareIfLibraryChanged(): Promise<void> {
	if (sharingNow || !onlineConnected() || !onlineSwitches().share) return;
	try {
		const entries = db.prepare('SELECT max(updated_at) AS at, count(*) AS n FROM entries').get() as { at: string | null; n: number };
		const others = db.prepare('SELECT max(id) AS id, count(*) AS n FROM profile_titles').get() as { id: number | null; n: number };
		const mark = `${entries.at}|${entries.n}|${others.id}|${others.n}`;
		if (mark === libraryMark) return;
		const first = !libraryMark;
		libraryMark = mark;
		// (The first look only notes where things stand: startOnline sends soon after starting anyway.)
		if (first) return;
		sharingNow = true;
		await serialSharing(async () => {
			await shareSeen();
			await shareActivity();
		});
	} catch {
	} finally {
		sharingNow = false;
	}
}

/** Says hello, shares what each profile has watched (looked at every 10 minutes, sent when it changed), and keeps the synced profiles in step every two minutes. */
export function startOnline(): void {
	if (!onlineConnected()) return;
	// News the moment it comes (onlinePush.ts): also when coming back from "offline for now".
	void import('./onlinePush').then((m) => m.startPush()).catch(() => {});
	if (started) return;
	started = true;
	const hello = () => void cloud<{ account: Me }>('/v1/hello', { profile: 0, body: { house: houseName() } }).then((answer) => keepMe(0, answer.data?.account));
	setTimeout(hello, 20_000).unref?.();
	setTimeout(() => void serialSharing(shareSeen).catch(() => {}), 90_000).unref?.();
	setInterval(() => void serialSharing(shareSeen).catch(() => {}), 10 * 60 * 1000).unref?.();
	// Lately watched, for friends' feed: soon after start, then every 5 minutes (sent only when changed).
	setTimeout(() => void serialSharing(shareActivity).catch(() => {}), 60_000).unref?.();
	setInterval(() => void serialSharing(shareActivity).catch(() => {}), 5 * 60 * 1000).unref?.();
	// A rating or status changed: sent within about 20 s, not at the next 10-minute look (owner,
	// 2026-11-16: "changed a rating... it took forever" on the profile).
	setInterval(() => void shareIfLibraryChanged(), 20_000).unref?.();
	// Progress in step: every 2 minutes while in use, every 20 when not (everyRound above).
	everyRound(() => {
		for (const profile of syncProfiles()) void syncNow(profile);
	}, 3_000);
	// Libraries kept in step, by their own switch (librarySync.ts).
	void import('./librarySync').then((m) => m.startLibrarySync()).catch(() => {});
	// Your own lists: the public ones for friends, all of them for your other computers.
	void import('./listsOnline').then((m) => m.startListsOnline()).catch(() => {});
}
