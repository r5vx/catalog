/**
 * Watching together: two (or more) houses watching the same thing in step. Play, pause and skips
 * in one house happen in the others; each house plays from its own computer and its own copy, so
 * no video goes between them. Only "what's playing, where, and whether it's paused" does, through
 * the meeting point (src/lib/server/online.ts; the `cloud/` folder).
 *
 * A room has a six-letter code. Whoever starts it gives the code to the others (Friends → Watch
 * together). The room says what's playing; someone in the room who opens that same film or episode
 * is kept in step with it. Opening something else leaves them out of step until they open it.
 *
 * Kept in step by asking the meeting point every second and a half (every eight seconds while
 * nobody else is in the room): the room's state carries the server's clock at the moment it was
 * set, so each house works out where "now" is. While news comes the moment it happens (the
 * meeting point rings this computer when the room changes: lib/server/onlinePush.ts), the room is
 * asked at once on news instead, and otherwise only every half minute (still there, who left).
 *
 * Watching along: with "Let friends watch along" on (the library's Friends), the player starts a
 * room by itself when something plays, and friends see a Watch along button beside what you're
 * watching, which puts them in that room. That's on unless turned off, so most people watch in a room
 * with nobody else in it: what only makes sense together asks `inCompany()`, never for the room's code.
 *
 * The mini player's window is in whatever room the big one is: whichever of the two plays is in step, and
 * is offered what the others start.
 *
 * Paused by the player, not the person (changing to a sharper copy, a reload): the room is told
 * why (`waiting`), so the others see "Ann is switching to the sharpest copy", not "Ann paused"
 * (owner, 2026-11-15: it named the person). The same for someone who has gone to another page: the
 * others can play on without them, and they come back in step.
 *
 * The room plays, pauses and moves the video through the player's own ways (`RoomPlayer`), never the
 * video itself: the player started one again that it hadn't paused.
 *
 * The room's chat and any whispers ride along with each look at the room (src/lib/chat.svelte.ts).
 */
import { takeChat, chat, chatRoomCheck, chatRoomNews } from '$lib/chat.svelte';
import { askOnce } from '$lib/askOnce';

export type RoomState = {
	title: string;
	type: 'tv' | 'movie';
	year: string;
	season: number;
	episode: number;
	playing: boolean;
	position: number;
	/** The server's clock when this was said. */
	at: number;
	/** Who said it. */
	by: string;
	/** Paused by their player (loading a copy, say), not by them: why, in a few words (`pauseLine`). '' otherwise. */
	waiting?: string;
};

/** Someone in the room: their name and picture (Settings → Online; `avatar` 0 means none). */
export type RoomPerson = { id: string; name: string; avatar: number; me: boolean };
type RoomAnswer = { code: string; host: boolean; state: RoomState; rev: number; now: number; people: RoomPerson[]; same?: boolean; error?: string; chat?: Parameters<typeof takeChat>[0] };
export type Playing = {
	title: string;
	type: 'tv' | 'movie';
	year: string;
	season: number;
	episode: number;
	/**
	 * The name it was asked for, when its source calls it something else: Watch along opens the
	 * friend's name, and this computer's source may spell it its own way (2026-11-23: watch along
	 * never jumped to the friend's place).
	 */
	asked?: string;
};

/** The room this screen is in ('' when none), for the pages. */
export const together = $state({
	code: '',
	host: false,
	people: [] as RoomPerson[],
	state: null as RoomState | null,
	problem: '',
	notice: '',
	/**
	 * Watching along with this friend (their name): this screen follows the room and never moves
	 * it, like listening along on Spotify. '' in a room joined by its code, where everyone's play,
	 * pause and skips count (a group session).
	 */
	following: '',
	/**
	 * Someone else in the room started something this screen isn't playing: offered here ("Ann
	 * started Inception: Join?", lib/ChatOverlay.svelte) until it's answered or something else starts.
	 */
	offer: null as RoomState | null
});

/** Somebody else is in the room too. */
export const inCompany = () => together.people.some((person) => !person.me);

// (In a room, messages come with the room's looks: the chat's own looks wait.)
chatRoomCheck(() => Boolean(together.code));

const KEPT = 'catalog:room';
const KEPT_FOLLOWING = 'catalog:room-following';
const ASK_EVERY = 1500;
/** While nobody else is in the room there's nobody to keep in step with: asked this seldom. */
const ASK_EVERY_ALONE = 8000;
/** While the room's changes come the moment they happen: a look this often anyway (a room member is let go after two minutes unseen). */
const ASK_EVERY_LIVE = 30_000;
/** Further apart than this and the video jumps to where the room is. */
const OUT_OF_STEP = 1.5;
/** The same, for the look every few seconds while nothing changed: a little drift is left alone. */
const DRIFTED = 3;
/**
 * Closer than this while the room plays, the video catches up by playing a little faster (or waits
 * by playing a little slower) instead of jumping. Every jump makes a slow TV load again, and the
 * room has moved on by the time it has: a Fire TV chased 0:43 → 0:18 → 0:55 → 0:58 and kept
 * stopping (reports 168–176, 2026-12-10).
 */
const NUDGE_WITHIN = 10;
/** Close enough: back to normal speed. */
const IN_STEP = 0.4;

let rev = 0;
/** How far the server's clock is ahead of this screen's. */
let clockAhead = 0;
let roomChange = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The room was left by hand: the player doesn't start another by itself until one is started or joined again. */
let leftByHand = false;
/** The room is one the player started by itself (for watching along), not one started or joined by hand. */
let startedByPlayer = false;
/** That player has closed. */
let playerGone = false;
/** The video plays in the other window: the mini player's, or for that one, the big one. */
let elsewhere = false;

/** The player here, as the room uses it. */
export type RoomPlayer = {
	/** What the video is. */
	playing: () => Playing;
	/** Paused (or played) as if by hand. */
	hold: (paused: boolean) => void;
	/** To this moment. */
	move: (to: number) => void;
	/** Shows a line ("Ann pressed pause"). */
	note: (text: string) => void;
	/** The room went to another episode of the show playing here. */
	follow: (state: RoomState) => void;
};
let attached: (RoomPlayer & { video: HTMLVideoElement }) | null = null;

/** Until when the video's own play and pause events are the room's doing, not the person's. */
let applyingUntil = 0;
/**
 * What was done here last: has the room heard it? Until it has, its word is from before that, and
 * isn't put onto the video (a pause was undone while it was on its way, and while the server was away).
 * What's lost is said again at the next look for drift.
 */
let word: 'heard' | 'sent' | 'lost' = 'heard';
/** How many words this screen has said: only the newest one's answer counts. */
let words = 0;
/**
 * When the room last moved this video (0: it hasn't, or that move has landed). The "moved" event
 * that follows is the room's doing, however long the move took: told to the room as news, a slow
 * move here set the whole room back by the time it took, and the houses pulled each other
 * backwards in turn.
 */
let roomSeekAt = 0;
/**
 * The video here was still loading when it had to go to the room's place: it goes there as soon as it has loaded, and
 * until then no place of its own is told (the one it was left at threw everyone there).
 */
let late = false;
/** How long a move takes to land here, in seconds: the next one aims that far ahead. */
let seekTakes = 0;
/** Moves made one after another to catch the room up (a first slow one lands behind it). */
let chasing = 0;
/** The speed this file set to catch up (so a speed the person picked is never undone), or 0. */
let nudgedRate = 0;

/** Normal speed again, if this file changed it. */
function stopNudging(video: HTMLVideoElement): void {
	if (nudgedRate && video.playbackRate === nudgedRate) video.playbackRate = 1;
	nudgedRate = 0;
}

async function ask<T>(path: string, method = 'GET', body?: unknown): Promise<T | null> {
	const mine = roomChange;
	const code = together.code;
	try {
		const response = await fetch(`/api/online/c/${path}`, {
			method,
			headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
		const data = await response.json().catch(() => null);
		if (mine !== roomChange || code !== together.code) return null;
		if (!response.ok) {
			together.problem = data?.error ?? "The room couldn't be reached";
			return null;
		}
		together.problem = '';
		return data as T;
	} catch {
		if (mine !== roomChange || code !== together.code) return null;
		together.problem = "The room couldn't be reached";
		return null;
	}
}

/** My own name in the room (to tell my own doings from the others'). */
const myName = () => together.people.find((person) => person.me)?.name ?? '';

/**
 * The room's state changed to another film or episode: offered to this screen when someone else
 * started it and this screen isn't on it.
 */
function offerIfNew(before: RoomState | null, state: RoomState): void {
	if (!state?.title || elsewhere) return;
	const changed = !before || !before.title || before.title.toLowerCase() !== state.title.toLowerCase() || before.season !== state.season || before.episode !== state.episode;
	if (!changed) return;
	const here = attached?.playing();
	if (here && sameThing(here, state)) {
		together.offer = null;
		return;
	}
	// (The player follows a show's next episode by itself; only what the person isn't watching is asked.)
	if (here && here.type === 'tv' && state.type === 'tv' && sameTitle(here, state)) return;
	// Never what this person started themselves (owner, 2026-11-15: reopening Catalog rejoined the
	// room their own player had started earlier, and offered them their own film as "Ann started…").
	if (state.by && state.by === myName()) return;
	together.offer = state;
}

function updatePeople(people: RoomPerson[], first = false): void {
	if (!first) {
		const joined = people.filter((person) => !person.me && !together.people.some((known) => known.id === person.id));
		const left = together.people.filter((person) => !person.me && !people.some((known) => known.id === person.id));
		const notice = [...joined.map((person) => `${person.name} joined`), ...left.map((person) => `${person.name} left the room`)].join(' · ');
		if (notice) {
			together.notice = notice;
			attached?.note(notice);
		}
	} else together.notice = '';
	together.people = people;
}

function took(answer: RoomAnswer): void {
	rev = answer.rev;
	clockAhead = answer.now - Date.now();
	const first = !together.state || together.code !== answer.code;
	together.code = answer.code;
	together.host = answer.host;
	updatePeople(answer.people, first);
	const before = together.state;
	together.state = answer.state;
	if (answer.chat) takeChat(answer.chat, true);
	offerIfNew(first ? null : before, answer.state);
	try {
		localStorage.setItem(KEPT, answer.code);
	} catch {}
	if (word !== 'sent') {
		word = 'heard';
		if (first) fallIn();
		else apply(before);
	}
	if (!timer) lookLater();
	if (early === answer.code) void lookOnce();
	early = '';
}

/** The next look at the room: soon with company, seldom alone; seldom too while its news comes by itself. */
function lookLater(): void {
	clearTimeout(timer);
	timer = setTimeout(async () => {
		await lookOnce();
		if (together.code) lookLater();
	}, chat.live ? ASK_EVERY_LIVE : inCompany() ? ASK_EVERY : ASK_EVERY_ALONE);
}

let looking = false;
let lookAgain = false;
/** News of this room came before the answer that let this screen into it: something may have changed since. */
let early = '';

/** One look at a time: news during one is looked at straight after it. */
async function lookOnce(): Promise<void> {
	if (looking) {
		lookAgain = true;
		return;
	}
	looking = true;
	try {
		do {
			lookAgain = false;
			await look();
		} while (lookAgain && together.code);
	} finally {
		looking = false;
	}
}

// News: someone in the room played, paused, moved, came, went or said something (or a whisper came,
// which rides along with the room's look). Looked at now, and the next look set again from here.
chatRoomNews((code) => {
	if (!together.code) early = code ?? '';
	if (!together.code || (code && code !== together.code)) return;
	clearTimeout(timer);
	void lookOnce().then(() => together.code && lookLater());
});

/** A room started here; its code is in `together.code`. */
export async function startRoom(): Promise<boolean> {
	const mine = ++roomChange;
	leftByHand = false;
	startedByPlayer = false;
	const now = attached ? stateNow() : { title: '', type: 'movie', year: '', season: 0, episode: 0, playing: false, position: 0 };
	const answer = await ask<RoomAnswer>('rooms', 'POST', now);
	if (mine !== roomChange) return false;
	if (answer) took(answer);
	return Boolean(answer);
}

/** Into a room by its code (everyone controls it), or, with `following`, watching along with that friend (they control it). */
export async function joinRoom(code: string, following = ''): Promise<boolean> {
	const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
	if (clean.length !== 6) {
		together.problem = 'A room code is six letters and digits';
		return false;
	}
	const mine = ++roomChange;
	const answer = await ask<RoomAnswer>(`rooms/${clean}/join?msg=`, 'POST', {});
	if (mine !== roomChange) return false;
	if (answer) {
		leftByHand = false;
		startedByPlayer = false;
		together.following = following;
		try {
			if (following) localStorage.setItem(KEPT_FOLLOWING, following);
			else localStorage.removeItem(KEPT_FOLLOWING);
		} catch {}
		took(answer);
		// (Someone is here now: looked at often from the start.)
		lookLater();
	}
	return Boolean(answer);
}

/** This screen knows of no room any more. */
function forget(): void {
	if (attached) stopNudging(attached.video);
	roomChange++;
	startedByPlayer = false;
	clearTimeout(timer);
	timer = undefined;
	together.code = '';
	together.state = null;
	together.people = [];
	together.notice = '';
	together.problem = '';
	together.following = '';
	together.offer = null;
	chat.room = [];
	// The box is in the root layout, so it stays open across this: a room that no longer exists can't be its recipient.
	if (chat.to === 'room') {
		chat.to = '';
		chat.toName = '';
	}
	rev = 0;
	word = 'heard';
}

export function leaveRoom(byHand = true): void {
	const code = together.code;
	forget();
	leftByHand = byHand;
	try {
		localStorage.removeItem(KEPT);
		localStorage.removeItem(KEPT_FOLLOWING);
	} catch {}
	if (code) void ask(`rooms/${code}/leave`, 'POST', {});
}

/** The room this computer's in, and whom it's watching along with. */
function keptRoom(): [string, string] {
	try {
		return [localStorage.getItem(KEPT) ?? '', localStorage.getItem(KEPT_FOLLOWING) ?? ''];
	} catch {
		return ['', ''];
	}
}

/** Back in the room this screen was in before the page was loaded again (once, by the root layout's ChatOverlay). */
export function rejoinKeptRoom(): void {
	if (new URLSearchParams(location.search).get('mini') === '1') {
		sameRoomAsBig();
		window.addEventListener('storage', (event) => event.key === KEPT && sameRoomAsBig());
		return;
	}
	const [kept, following] = keptRoom();
	// (A room nobody else is in is left again: it was this screen's own, from watching earlier.)
	if (kept) {
		const joining = joinRoom(kept, following);
		const mine = roomChange;
		void joining.then((ok) => mine === roomChange && !(ok && inCompany()) && leaveRoom(false));
	}
}

/** The mini player's window: in the room the big one is in now, which has joined it for both. */
function sameRoomAsBig(): void {
	const [kept, following] = keptRoom();
	if (kept === together.code) return;
	forget();
	together.code = kept;
	together.following = following;
	if (kept) void lookOnce().then(() => together.code && lookLater());
}

/**
 * The player closed (let go after it was left, or replaced). A room it started by itself ends with
 * it, or once the last one watching along has gone: it stayed open after the person stopped watching,
 * so reopening Catalog later found them "in a group" by themselves (owner, 2026-11-15).
 */
export function playerClosed(): void {
	playerGone = true;
	elsewhere = false;
	endIfOver();
}
function endIfOver(): void {
	if (together.code && startedByPlayer && playerGone && !inCompany()) leaveRoom(false);
}

/** A friend was invited into this room: it doesn't end with the player any more. */
export function keepRoom(): void {
	startedByPlayer = false;
}

/** The video plays in the other window now (`on`: what this one's does isn't told to the room any more), or in this one. */
export function playsElsewhere(on: boolean): void {
	elsewhere = on;
	if (on) attached = null;
}

async function look(): Promise<void> {
	if (!together.code) return;
	const mine = roomChange;
	const code = together.code;
	// Who's here as this screen knows it: the room answers with everyone when that's changed, even
	// with nothing new playing (a host never saw who joined: only what's playing moves `rev`).
	const known = together.people.map((person) => person.id).join(',');
	// (`msg`: the room's chat and whispers after the newest one this screen has, ride along.)
	const answer = await ask<RoomAnswer>(`rooms/${code}?rev=${rev}&people=${encodeURIComponent(known)}&msg=${chat.known ? chat.last : ''}`);
	if (mine !== roomChange || code !== together.code) return;
	// The room ended by itself (half a day with nothing new), or was left on another device of this person's.
	if (!answer) {
		const ended = /No such room/.test(together.problem);
		if (ended || /Join the room/.test(together.problem)) leaveRoom(!ended);
		return;
	}
	if (answer.same) {
		clockAhead = answer.now - Date.now();
		if (answer.chat) takeChat(answer.chat, true);
		// Someone came or went: only the list changes, nothing is moved on the video.
		if (answer.people) updatePeople(answer.people);
	} else if (answer.rev >= rev) took(answer);
	// (Lower: from before what was done here since asking.)
	endIfOver();
}

/* ------------------------------------------------------------ watching along */

let alongAsked = 0;
let alongAnswer = false;

/** Whether friends may watch along with this computer (the switch in the library's Friends). Asked at most once a minute. */
async function alongAllowed(): Promise<boolean> {
	if (Date.now() - alongAsked < 60_000) return alongAnswer;
	alongAsked = Date.now();
	try {
		// Already happy with a minute-old answer, so it shares the one the page asked for on opening.
		const status = await askOnce('/api/online?light=1').then((r) => (r.ok ? r.json() : null));
		alongAnswer = Boolean(status?.connected && status.switches?.along);
	} catch {
		alongAnswer = false;
	}
	return alongAnswer;
}

/** The switch was just changed: ask again next time. */
export function alongChanged(): void {
	alongAsked = 0;
}

/**
 * The player has a film or an episode open. Friends are told which year's it is (the saved place
 * doesn't know) and, when watching along is allowed, the room to join: one is started by itself
 * when there's none (`start`: not by the mini player, which is in the big window's).
 */
export async function nowPlaying(what: Playing, start = true): Promise<void> {
	if (start && !together.code && !leftByHand && (await alongAllowed()) && !together.code && (await startRoom())) startedByPlayer = true;
	try {
		await fetch('/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'watching', title: what.title, year: what.year, room: together.code }) });
	} catch {}
}

/** A name without capitals, punctuation or a year in brackets: "Spider-Man: Brand New Day" = "Spider-Man - Brand New Day". */
const plainName = (name: string) =>
	name
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/&/g, 'and')
		.replace(/\((19|20)\d\d\)/g, '')
		// (Every alphabet: with only a–z kept, any two Japanese or Arabic names were the same one.)
		.replace(/[^\p{L}\p{N}]+/gu, '');
/** The same film or show, by its name here or the name it was asked for. */
const sameTitle = (here: Playing, room: { title: string }) =>
	[here.title, here.asked].some((name) => Boolean(name) && plainName(name!) === plainName(room.title));
const sameThing = (a: Playing, b: Playing) => sameTitle(a, b) && a.type === b.type && a.season === b.season && a.episode === b.episode;

/**
 * What the room is told when someone's video stands still without them pressing pause. (In English
 * whatever their language: an older Catalog shows the words as they come. `pauseLine` says them here.)
 */
const WAITS = {
	loading: 'is loading the video',
	copy: 'is switching copies',
	sharpest: 'is switching to the sharpest copy',
	page: 'is on another page'
};
/** Someone's video is loading: it goes on by itself. */
export const stillLoading = (state: RoomState) => Boolean(state.waiting) && state.waiting !== WAITS.page;

/** What stopped the room. */
function pauseLine({ by, waiting }: RoomState): string {
	if (!waiting) return `${by} pressed pause`;
	if (waiting === WAITS.loading) return `${by} is loading the video…`;
	if (waiting === WAITS.copy) return `${by} is switching copies…`;
	if (waiting === WAITS.sharpest) return `${by} is switching to the sharpest copy…`;
	if (waiting === WAITS.page) return `${by} is on another page…`;
	return `${by} ${waiting}…`;
}

/** Whether a video that loads now stays paused, as everyone else's is. (Alone, the room's word is only this screen's own, from before.) */
export function roomPaused(what: Playing): boolean {
	const state = together.state;
	return Boolean(inCompany() && state?.title && sameThing(what, state) && !state.playing && !stillLoading(state));
}

/** Why the player itself has the video paused right now ('' when it hasn't): `holdRoom`. */
let holdReason = '';
let holdTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The player is about to pause the video itself (loading another copy, a reload): the room is told
 * why instead of "paused". Over when the video plays again, or after a minute at most.
 */
export function holdRoom(why: keyof typeof WAITS): void {
	holdReason = WAITS[why];
	clearTimeout(holdTimer);
	holdTimer = setTimeout(() => (holdReason = ''), 60_000);
}

function stateNow() {
	const { video, playing } = attached!;
	const on = !video.paused && !video.ended;
	if (on) holdReason = '';
	// (The name it was asked for stays here: the room is told the name its source gave.)
	const { asked: _asked, ...what } = playing();
	return { ...what, playing: on, position: placeNow(video.currentTime), waiting: on ? '' : holdReason };
}

/** Where the room is right now, in seconds into the video. */
export function roomPosition(state: RoomState): number {
	return state.playing ? state.position + (Date.now() + clockAhead - state.at) / 1000 : state.position;
}

/** The place told to the room: the video's, or the room's own while it isn't there yet. */
const placeNow = (here: number) => (late && together.state ? roomPosition(together.state) : here);

/**
 * The room's state, put onto the video playing here (when it's the same film or episode).
 * `steady`: nothing changed in the room, this is only the look for drift.
 */
function apply(before: RoomState | null, steady = false): void {
	const state = together.state;
	if (!attached || !state || !state.title) return;
	const { video, playing, hold, move, note } = attached;
	if (!sameThing(playing(), state)) {
		if (!steady && before && (before.season !== state.season || before.episode !== state.episode)) goAlong(state);
		return;
	}
	// Nobody else in the room: nothing to keep in step with. The room's word is only this screen's
	// own, often from before its last move (a resume or a skip not yet told), and following it threw
	// the video back to load again (a Fire TV, Will Trent 0:21 → 0:04, report 174, 2026-12-10).
	if (!inCompany()) {
		late = false;
		stopNudging(video);
		if (!steady) tell();
		return;
	}
	const where = roomPosition(state);
	const changedHands = !before || before.at !== state.at;
	if (changedHands || steady) chasing = 0;
	const apart = Math.abs(video.currentTime - where);
	const tolerance = state.playing ? (steady ? DRIFTED : OUT_OF_STEP) : 0.1;
	// Still loading here: a move ahead now only throws away what's coming and starts the wait again
	// (a TV watching along chased the room 0:11 → 0:16 → 0:33 → 0:44 and kept stopping to load,
	// report 93). It catches up once it plays again.
	if (steady && state.playing && video.readyState < 3 && !video.paused) return;
	// A few seconds apart while both play: a little faster or slower until in step, no jump.
	const nudging = state.playing && !video.paused && Number.isFinite(where) && apart <= NUDGE_WITHIN && (nudgedRate || video.playbackRate === 1);
	if (nudging && apart > IN_STEP && (apart > tolerance || nudgedRate)) {
		const behind = video.currentTime < where;
		const rate = behind ? (apart > 3 ? 1.25 : 1.1) : apart > 3 ? 0.8 : 0.9;
		if (video.playbackRate !== rate) video.playbackRate = rate;
		nudgedRate = rate;
	} else if (nudgedRate && (apart <= IN_STEP || !state.playing || video.paused)) {
		stopNudging(video);
	}
	const out = !nudging && apart > tolerance && Number.isFinite(where);
	// (Just opened, a video that's moving is on its way to where it was left.)
	late = out && (video.readyState === 0 || (video.seeking && (late || !before)));
	// (A move still under way isn't started again: on a slow line that would never let it land.)
	if (out && !late && !video.seeking) {
		stopNudging(video);
		roomSeekAt = Date.now();
		// While the room plays on, aim for where it will be once the move has landed.
		move(Math.max(0, where + (state.playing ? seekTakes : 0)));
	}
	if (state.playing) {
		if (!video.paused) return;
		applyingUntil = Date.now() + 1500;
		hold(false);
		// (After their player's own wait it just goes on: they never pressed anything.)
		if (changedHands && before && !before.waiting) note(`${state.by} pressed play`);
		return;
	}
	const played = !video.paused;
	// Someone's pause also holds a video that's still loading here. (Their player's own wait doesn't: two of them would wait for each other.)
	if (played || (changedHands && !stillLoading(state) && state.by !== myName())) {
		applyingUntil = Date.now() + 1500;
		hold(true);
	}
	if (changedHands && before && (played || before.playing || (state.waiting && !before.waiting))) note(pauseLine(state));
}

/** The room is at another episode of the show playing here: this house goes there too. */
function goAlong(state: RoomState): void {
	const here = attached!.playing();
	if (state.type === 'tv' && here.type === 'tv' && sameTitle(here, state)) attached!.follow(state);
}

/** What plays here falls in step with a room that's on the same thing; else the room is told what this is. `back`: see `attachTogether`. */
function fallIn(back = false): void {
	const state = together.state;
	if (!attached || !state) return;
	if (state.title && sameThing(attached.playing(), state)) apply(null);
	// (The others may have gone on meanwhile: they aren't fetched back.)
	else if (back && state.title) goAlong(state);
	else tell();
}

/** The video played, paused or moved: the room's own doing is left at that, the person's is told. */
function heard(event: Event): void {
	const loaded = event.type === 'loadeddata';
	if (late && (loaded || event.type === 'seeked')) return apply(null);
	if (loaded) return;
	if (event.type === 'seeked' && roomSeekAt) {
		const took = (Date.now() - roomSeekAt) / 1000;
		roomSeekAt = 0;
		// (Over 20 s it wasn't that move landing: the person moved it since.)
		if (took < 20) {
			seekTakes = Math.min(8, took);
			// A slow move landed behind the room: once or twice more, now aimed ahead by how long it
			// took. Only when it's far behind: closer, playing a little faster catches up without
			// another wait to load.
			const state = together.state;
			const far = !state || !attached || Math.abs(attached.video.currentTime - roomPosition(state)) > NUDGE_WITHIN;
			if (far && chasing < 2) {
				chasing++;
				apply(together.state);
			}
			return;
		}
	}
	tell(event.type === 'seeked');
}

/** What happened on this screen, told to the room (never while watching along: the friend leads). `moved`: the video went somewhere else. */
function tell(moved = false): void {
	const state = together.state;
	// (Not known yet what the room is on: `took` goes on from there.)
	if (!attached || !state || together.following) return;
	const mine = stateNow();
	// The room's own doing a moment ago, heard back from the video. (A pause pressed right after a friend's play is the person's own.)
	if (!moved && Date.now() < applyingUntil && mine.playing === state.playing) return;
	// Something else than the room is watching: only the one who started the room moves it there.
	if (state.title && !sameThing(mine, state) && !together.host) return;
	// Already what the room says (an echo of its own doing): nothing to tell.
	if (state.title && sameThing(mine, state) && mine.playing === state.playing && (state.waiting ?? '') === mine.waiting && Math.abs(mine.position - roomPosition(state)) < OUT_OF_STEP) word = 'heard';
	else say(mine);
}

/** Told to the room, whose answer is how things stand there now. */
function say(mine: ReturnType<typeof stateNow>): void {
	const nth = ++words;
	word = 'sent';
	void ask<RoomAnswer>(`rooms/${together.code}/state`, 'PUT', mine).then((answer) => {
		if (nth !== words) return;
		word = answer ? 'heard' : 'lost';
		if (!answer) return;
		rev = answer.rev;
		clockAhead = answer.now - Date.now();
		together.state = answer.state;
		updatePeople(answer.people);
	});
}

/** The player is left for another page, its video paused there: the others are told why. */
export function stepAside(here: Playing, position: number): void {
	const state = together.state;
	if (!together.code || together.following || !state?.playing || !sameThing(here, state)) return;
	const { asked: _asked, ...what } = here;
	say({ ...what, playing: false, position: placeNow(position), waiting: WAITS.page });
}

/**
 * The player's video joins the room this screen is in: its play, pause and skips are told to the
 * room, and the room's are done to it. `back`: it was there before, and is shown again after another
 * page. Returns what undoes it.
 */
export function attachTogether(video: HTMLVideoElement, player: RoomPlayer, back = false): () => void {
	attached = { video, ...player };
	playerGone = false;
	late = false;
	roomSeekAt = 0;
	// (How long a move took on the video before says nothing about this one: joining landed seconds ahead.)
	seekTakes = 0;
	chasing = 0;
	if (together.offer && sameThing(player.playing(), together.offer)) together.offer = null;
	// (What the room did to the video before this one is no reason to keep quiet about this one.)
	applyingUntil = 0;
	const events = ['play', 'pause', 'seeked', 'loadeddata'] as const;
	for (const event of events) video.addEventListener(event, heard);
	fallIn(back);
	// Drifted apart (a stall here, say): looked at every few seconds.
	const steady = setInterval(() => {
		if (word === 'heard') apply(together.state, true);
		else if (word === 'lost' && inCompany()) tell();
	}, 5000);
	return () => {
		clearInterval(steady);
		stopNudging(video);
		for (const event of events) video.removeEventListener(event, heard);
		late = false;
		if (attached?.video === video) attached = null;
	};
}
