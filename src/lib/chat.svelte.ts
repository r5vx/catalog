/**
 * Messages between friends, through the meeting point (cloud/src/worker.js, /v1/messages):
 * whispers to one friend, and the chat of a watch-together room. New ones show for a few seconds
 * in the bottom-right corner, over the player too (lib/ChatOverlay.svelte); the Messages page
 * (/messages) keeps every whisper.
 *
 * Asked for every 15 seconds while talking, less often when quiet (askEvery). In a room, they ride along with the room's
 * own looks instead (src/lib/watchTogether.svelte.ts), so a room costs no extra asking.
 *
 * News the moment it happens (2026-11-18): this computer hears from the meeting point when a whisper
 * comes or a room changes (src/lib/server/onlinePush.ts), and tells each page (/api/online/news).
 * The page then asks at once, so a whisper shows in about a second; while that line is open the
 * looks of its own are only a safety look every few minutes. Without it, as often as before. The same
 * line says when a friend sent a list or a recommendation (src/lib/notices.svelte.ts).
 */
import { lookForNotices, lookForNoticesAfter } from '$lib/notices.svelte';
import { askOnce } from '$lib/askOnce';

export type Message = {
	id: number;
	/** Who sent it (their account id), their name and picture. */
	from: string;
	name: string;
	avatar: number;
	/** A whisper: whom to. '' for a room's line. */
	to: string;
	/** A room's line: its code. '' for a whisper. */
	room: string;
	text: string;
	at: number;
	/** Sent from here. */
	mine?: boolean;
};

type ChatAnswer = { messages: Message[]; last: number; history?: Message[]; unread?: number };

/** How long a new message stays in the corner. */
const SHOWN_FOR = 7000;
/**
 * How often to ask (owner, 2026-11-15: "ask less often"): every 15 s while talking (a message came
 * or went in the last 5 minutes, or the box or the Messages page is open), every 60 s when quiet,
 * every 3 minutes while Catalog is behind other windows, never while it's minimized. Coming back to it
 * asks at once.
 */
const ASK_TALKING = 15_000;
const ASK_QUIET = 60_000;
const ASK_AWAY = 3 * 60_000;
const TALKING_FOR = 5 * 60_000;
/** While news comes the moment it happens: a look now and then anyway, in case some went missing. */
const ASK_SAFETY = 5 * 60_000;
/** Without that line: what friends sent is looked for this often. */
const NOTICES_EVERY = 5 * 60_000;
let lastTalk = 0;
let lastLook = 0;

/** A video is playing on this screen: someone is looking at it, even with another window in front (a game, 2026-11-18). */
function videoPlaying(): boolean {
	return [...document.querySelectorAll('video')].some((video) => !video.paused && !video.ended);
}

function askEvery(): number {
	if (chat.live) return ASK_SAFETY;
	const looking = document.hasFocus() || videoPlaying();
	if (chat.open || Date.now() - lastTalk < TALKING_FOR || (looking && location.pathname === '/messages')) return ASK_TALKING;
	return looking ? ASK_QUIET : ASK_AWAY;
}

export const chat = $state({
	/** The newest message id this screen knows of. */
	last: 0,
	/** The first answer came (until then `last` means nothing: 0 can also be "no message yet"). */
	known: false,
	/** Whispers not read yet (the Friends page's Messages button). */
	unread: 0,
	/** New messages in the corner, newest last. */
	shown: [] as Message[],
	/** The room's chat, as far as this screen has seen it. */
	room: [] as Message[],
	/** Whispers that came while this screen was open, newest last (the corner's box shows them). */
	whispers: [] as Message[],
	/** Goes up with every new whisper, so the Messages page knows to look again. */
	heard: 0,
	/** The box for typing is open. */
	open: false,
	/** Whom the box sends to: 'room', or a friend's account id. */
	to: '' as string,
	toName: '',
	/** This computer is online (asked once at the start). */
	online: false,
	/** The round chat button shows (Settings → Online, "Show the chat button"). */
	button: false,
	/** Friends this person has: -1 until known. With none (and no room) there's no chat button. */
	friends: -1,
	/** News comes the moment it happens (the line to this computer is open, and its socket to the meeting point). */
	live: false
});

let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
/** Is this screen in a room? (Told by watchTogether, which asks for messages itself then.) */
let inRoom: () => boolean = () => false;

export function chatRoomCheck(check: () => boolean): void {
	inRoom = check;
}

/** What the room does on news: looks now (`code`: the room that changed; none: whatever room this screen is in). */
let roomNews: (code?: string) => void = () => {};
export function chatRoomNews(run: (code?: string) => void): void {
	roomNews = run;
}

/** New messages, from a look of our own or one riding along with the room's. */
export function takeChat(answer: ChatAnswer, fromRoom = false): void {
	if (!answer) return;
	if (answer.history) chat.room = answer.history;
	if (!chat.known) {
		chat.known = true;
		chat.last = answer.last ?? 0;
		if (typeof answer.unread === 'number') chat.unread = answer.unread;
		// (A first answer has nothing new in it: only where things stand.)
		if (!answer.messages?.length) return;
	}
	if (typeof answer.unread === 'number' && !fromRoom) chat.unread = answer.unread;
	for (const message of answer.messages ?? []) {
		if (message.id <= chat.last) continue;
		chat.last = Math.max(chat.last, message.id);
		if (message.room) chat.room = [...chat.room, message].slice(-100);
		else {
			chat.whispers = [...chat.whispers, message].slice(-50);
			chat.heard++;
			// (Counted here when the room brought it; our own looks say the real number.)
			if (fromRoom) chat.unread++;
		}
		show(message);
		if (!message.room) notify(message);
		lastTalk = Date.now();
	}
	chat.last = Math.max(chat.last, answer.last ?? 0);
}

/**
 * An invite to watch together is an ordinary whisper with the room's code in it (a friend's older
 * Catalog still shows the code to type in). `inviteRoom` finds the code, for a Join button.
 */
export function roomInviteText(code: string): string {
	return `Watch together with me: room ${code}`;
}
export function inviteRoom(text: string): string | null {
	return text.match(/^Watch together with me: room ([A-Z0-9]{6})$/)?.[1] ?? null;
}

/** The same friend isn't invited again for a minute (Windows notifications must not pile up). */
const INVITE_GAP = 60_000;
const inviteStoreKey = (friend: string) => `catalog:invite-sent:${friend}`;
export function inviteWaitLeft(friend: string): number {
	if (!friend || typeof localStorage === 'undefined') return 0;
	try {
		const at = Number(localStorage.getItem(inviteStoreKey(friend)) || 0);
		return Math.max(0, Math.min(INVITE_GAP, at + INVITE_GAP - Date.now()));
	} catch {
		return 0;
	}
}
function rememberInvite(friend: string): void {
	try {
		localStorage.setItem(inviteStoreKey(friend), String(Date.now()));
	} catch {}
}

/** Do not disturb (the status beside My profile): messages come in and count, with no pop-ups. */
let quiet = false;
export function setChatQuiet(on: boolean): void {
	quiet = on;
}

function show(message: Message): void {
	if (quiet && !message.mine) return;
	chat.shown = [...chat.shown, message].slice(-5);
	setTimeout(() => (chat.shown = chat.shown.filter((one) => one !== message && one.id !== message.id)), SHOWN_FOR);
}

/** What a click on a whisper's notice does (the corner opens the box to them). */
let onNoticeClick: (message: Message) => void = () => {};
export function chatNoticeClick(run: (message: Message) => void): void {
	onNoticeClick = run;
}

/**
 * A whisper while Catalog isn't the window in front (a game over it, 2026-11-18): a Windows notice
 * too, since the corner can't be seen. Not where there's no Notification (TVs), and one per whisper.
 */
function notify(message: Message): void {
	if (quiet || message.mine || document.hasFocus() || typeof Notification === 'undefined') return;
	try {
		if (Notification.permission === 'default') void Notification.requestPermission();
		if (Notification.permission !== 'granted') return;
		const code = inviteRoom(message.text);
		// A repeat invite to the same room replaces its Windows notice instead of stacking.
		const notice = new Notification(message.name, { body: message.text, tag: code ? `invite-${message.from}-${code}` : `whisper-${message.id}` });
		notice.onclick = () => {
			window.focus();
			onNoticeClick(message);
			notice.close();
		};
	} catch {}
}

let looking = false;
let lookAgain = false;

async function look(): Promise<void> {
	// (One look at a time: news during one is looked at straight after it.)
	if (looking) {
		lookAgain = true;
		return;
	}
	looking = true;
	try {
		do {
			lookAgain = false;
			lastLook = Date.now();
			try {
				const response = await fetch(`/api/online/c/messages?after=${chat.known ? chat.last : ''}`);
				if (response.ok) takeChat(await response.json());
			} catch {}
		} while (lookAgain);
	} finally {
		looking = false;
	}
}

/** News: the room looks if this screen is in one (whispers ride along with it), else the chat does. */
function lookNow(): void {
	if (inRoom()) roomNews();
	else void look();
}

let news: EventSource | null = null;
let leftListening = false;

/** The line for news from this computer (once). EventSource opens it again by itself when it drops. */
function listenForNews(): void {
	if (news || typeof EventSource === 'undefined') return;
	news = new EventSource('/api/online/news');
	news.addEventListener('live', (event) => {
		let now = false;
		try {
			now = JSON.parse((event as MessageEvent).data)?.live === true;
		} catch {}
		if (now === chat.live) return;
		chat.live = now;
		// (Back to looking often, or not: the room's next look is set by it.)
		if (inRoom()) roomNews();
	});
	news.addEventListener('msg', lookNow);
	news.addEventListener('notice', () => void lookForNotices(quiet));
	news.addEventListener('resync', () => {
		lookNow();
		lookForNoticesAfter(60_000, quiet);
	});
	news.addEventListener('room', (event) => {
		try {
			roomNews(String(JSON.parse((event as MessageEvent).data)?.code ?? ''));
		} catch {}
	});
	news.addEventListener('error', () => {
		// (Not open now: looked for as often as before until it is again, and looked at once then.)
		if (chat.live) {
			chat.live = false;
			if (inRoom()) roomNews();
		}
	});
	news.addEventListener('open', () => {
		if (chat.known) lookNow();
	});
}

/**
 * The line closed when the page is left, and opened again when Back brings it back. Browsers keep a
 * left page whole for a while, line included, and allow six to one computer: after six page loads
 * the next page never opened (2026-12-11).
 */
if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', () => {
		news?.close();
		leftListening = leftListening || news !== null;
		news = null;
	});
	window.addEventListener('pageshow', (event) => {
		if (!event.persisted || !leftListening) return;
		leftListening = false;
		listenForNews();
	});
}

/** Waits a short while and looks again whenever it's due (so a quiet wait shortens when talk starts). */
function lookLater(): void {
	clearTimeout(timer);
	timer = setTimeout(async () => {
		// (In a room, the room's looks bring them; while Catalog is minimized, nothing.)
		if (!document.hidden && !inRoom() && Date.now() - lastLook >= askEvery() - 1000) await look();
		if (!document.hidden && !chat.live) lookForNoticesAfter(NOTICES_EVERY, quiet);
		lookLater();
	}, 5000);
}

/** Back to Catalog after a while away: asked now, not at the next turn. */
function lookNowIfStale(): void {
	if (!document.hidden && !inRoom() && Date.now() - lastLook > (chat.live ? ASK_SAFETY : ASK_TALKING)) void look();
}

let running = false;
let onlineTimer: ReturnType<typeof setInterval> | undefined;

/**
 * Asks this computer (not the meeting point) whether it's online now.
 *
 * `shared`: the first check, as the app opens, where the friends list and the chat box are asking
 * the very same thing at the same moment — one question between them. Later checks (every 20 s, or
 * a Whisper press) always ask afresh, since the whole point of them is to notice a change.
 */
async function checkOnline(shared = false): Promise<void> {
	try {
		const status = await (shared ? askOnce('/api/online?light=1') : fetch('/api/online?light=1')).then((r) => (r.ok ? r.json() : null));
		chat.online = Boolean(status?.connected);
		if (status?.switches) chat.button = status.switches.chatButton === true;
	} catch {}
}

/** Messages start being asked for (once). */
async function begin(): Promise<void> {
	if (running || !chat.online) return;
	running = true;
	clearInterval(onlineTimer);
	listenForNews();
	void lookForNotices(true);
	await look();
	lookLater();
	document.addEventListener('visibilitychange', lookNowIfStale);
	window.addEventListener('focus', lookNowIfStale);
}

/** Not online yet: looked at again now (a Whisper press), and the chat starts if it is. */
async function wake(): Promise<void> {
	if (running) return;
	await checkOnline();
	await begin();
}

/**
 * Started once, by the root layout. When this Catalog isn't online yet (joined after it was
 * opened: a friend's first evening), it looks again every 20 s and on every Whisper press, so the
 * chat button comes without restarting Catalog. (Only this computer is asked, never the server.)
 */
export async function startChat(): Promise<void> {
	if (started) return;
	started = true;
	await checkOnline(true);
	if (chat.online) return begin();
	onlineTimer = setInterval(() => {
		if (!document.hidden) void wake();
	}, 20_000);
}

/** Sends a line: to the room this screen is in (`room` is its code), or a whisper to a friend. */
export async function sendMessage(text: string, to: { room?: string; friend?: string }): Promise<Message | null> {
	const clean = text.trim().slice(0, 500);
	if (!clean) return null;
	const invite = Boolean(to.friend) && inviteRoom(clean) !== null;
	if (invite && to.friend && inviteWaitLeft(to.friend) > 0) return null;
	try {
		const response = await fetch('/api/online/c/messages', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(to.room ? { room: to.room, text: clean } : { to: to.friend, text: clean })
		});
		const answer = await response.json().catch(() => null);
		if (!response.ok || !answer?.message) return null;
		const message = { ...answer.message, mine: true } as Message;
		if (invite && to.friend) rememberInvite(to.friend);
		lastTalk = Date.now();
		if (message.room) chat.room = [...chat.room, message].slice(-100);
		else chat.whispers = [...chat.whispers, message].slice(-50);
		return message;
	} catch {
		return null;
	}
}

/** Whispers from `friend` were read, up to `upto` (else every one that has come so far). */
export async function markRead(friend: string, upto = chat.last): Promise<void> {
	if (!upto) return;
	try {
		const response = await fetch('/api/online/c/messages/read', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ with: friend, upto })
		});
		const answer = await response.json().catch(() => null);
		if (typeof answer?.unread === 'number') chat.unread = answer.unread;
	} catch {}
}

/** Opens the box for typing, to the room or to one friend. */
export function openChat(to?: { id: string; name: string } | 'room'): void {
	if (to === 'room') {
		chat.to = 'room';
		chat.toName = '';
	} else if (to) {
		chat.to = to.id;
		chat.toName = to.name;
	}
	chat.open = true;
	// (Opening the box means talking: answers are looked for every 15 s from now.)
	lastTalk = Date.now();
	if (!running) void wake();
}
