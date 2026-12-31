/**
 * What Live TV's sites have in common (sources/daddylive.ts, cdnlivetv.ts, thetvapp.ts,
 * streamfree.ts, ondemand.ts, tdtchannels.ts; put together in liveGames.ts). Each has a schedule
 * of games with their channels. A channel is a page with a player in it: the desktop app opens it
 * out of sight and notes the playlist it asks for (electron/liveCapture.cjs), an address that's
 * only good for a few minutes. TDTChannels lists its always-on channels directly.
 */
import { atMost } from './atMost';
import { electronLiveCapture } from './electron-fetch';
import { getOrderCache, saveOrderCache } from './db/queries';
import { gameEnds, type LiveGame, type Sport } from '$lib/live';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A channel's playlist, and what it's asked with. */
export type LiveLink = {
	url: string;
	headers: Record<string, string>;
	/** When its token runs out. */
	until: number;
	/** Opens a sealed playlist's lines, and where its next token comes from (daddylive.ts). */
	key?: string;
	tokenAt?: string;
	/** A video file instead of a playlist (/api/live/direct sends it). */
	direct?: boolean;
	/** What its pieces are asked with, when not with the playlist's headers. */
	pieces?: Record<string, string>;
};

/** A channel that isn't one game's: it's on all day. `sport`: what its name says it's for ('other' for sport of any kind). */
export type AlwaysOn = { id: number; name: string; sport?: Sport; country: string };

export interface LiveSite {
	name: string;
	/** Whether a channel with this number is one of its own. */
	has(id: number): boolean;
	/** How many link attempts a playlist request may make when a site has several servers (default 2). */
	attempts?: number;
	/** Its games that aren't over, by when they start. `wait`: at most this long for new ones, when the kept ones are old. */
	games(wait?: number): Promise<LiveGame[]>;
	/** Whether it's still being asked, with nothing to show until it answers. */
	waiting(): boolean;
	/** Its channels that aren't a game's. */
	channels(): Promise<AlwaysOn[]>;
	/** Whether the channel is still there to play (a game's own goes with the game). */
	lists(id: number): boolean;
	/** Its playlist, fresh enough to use; `fresh`: the one had last stopped working. Null when it can't be had. */
	link(id: number, fresh?: boolean): Promise<LiveLink | null>;
	/** Its playlist didn't work: the next look starts over. */
	trouble(id: number): void;
	/** Which of its player servers the channel is on. */
	server?(id: number): string;
	/** Both for /api/diagnostics. */
	state(): Record<string, unknown>;
}

/** One of a site's pages or answers; throws why it couldn't be had. */
export async function askSite(url: string, { headers, timeout = 20_000 }: { headers?: Record<string, string>; timeout?: number } = {}): Promise<Response> {
	const resp = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
	if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
	return resp;
}

/** Why something didn't work, with when, for /api/diagnostics. */
export const why = (problem: unknown) =>
	`${String((problem as Error)?.cause ?? (problem as Error)?.message ?? problem)} (${new Date().toISOString()})`;

/**
 * Whether a game still belongs on the schedule: up to a day and a half ahead, and well past its
 * usual end, as one in overtime is still on (liveGames.ts asks the score which it is).
 */
const current = (game: LiveGame) => {
	const now = Date.now();
	return game.start + (gameEnds(game) - game.start) * 1.7 > now && game.start < now + 1.5 * DAY;
};

type Read = { games: LiveGame[]; channels?: AlwaysOn[]; /** Its channels' pages, by their numbers. */ pages?: [number, string][] };

/**
 * A site's schedule, renewed when it's older than 20 minutes. It's kept in the library too: Live
 * TV has something to show at once after a start, and when the site can't be reached (a friend's
 * had 0 games even after starting Catalog again, 2026-10-26).
 */
export class KeptSchedule {
	#key: string;
	#read: (before: LiveGame[]) => Promise<Read>;
	#patience: number;
	#kept: { at: number; games: LiveGame[]; channels: AlwaysOn[] } | null = null;
	/** A page stays known for a day after its game left the schedule: someone may still be watching it. */
	#pages = new Map<number, { page: string; seen: number }>();
	#opened = false;
	#asking: Promise<void> | null = null;
	#askedAt = 0;
	#answered = false;
	trouble = '';

	/** `read` throws when it can't tell what's on; it's given the games known so far. */
	constructor(key: string, read: (before: LiveGame[]) => Promise<Read>, patience = 1500) {
		this.#key = key;
		this.#read = read;
		this.#patience = patience;
	}

	async games(wait?: number): Promise<LiveGame[]> {
		this.#open();
		if (!this.#kept || Date.now() - this.#kept.at > 20 * MINUTE) {
			const asked = this.renew();
			// An old schedule is answered at once and the new one comes behind it. Not one whose games
			// are all over: it showed Live TV with 0 games for ten minutes.
			const patience = wait ?? (this.#kept?.games.some(current) ? 0 : this.#answered || this.#kept ? this.#patience : 8000);
			if (patience) await atMost(patience, asked);
		}
		return (this.#kept?.games ?? []).filter(current);
	}

	/** Asks the site: once for everyone waiting, and a minute apart (one that's down isn't asked by every page). */
	renew(): Promise<void> {
		if (this.#asking) return this.#asking;
		if (Date.now() - this.#askedAt < MINUTE) return Promise.resolve();
		this.#askedAt = Date.now();
		this.#asking = this.#read(this.#kept?.games ?? [])
			.then((read) => {
				const at = Date.now();
				read.games.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
				this.#take(read, at);
				this.trouble = '';
				saveOrderCache(this.#key, read, at);
			})
			.catch((problem) => {
				this.trouble = `schedule: ${why(problem)}`;
			})
			.finally(() => {
				this.#answered = true;
				this.#asking = null;
			});
		return this.#asking;
	}

	/** A channel's page; one nobody knows of waits for the new schedule. */
	async page(id: number): Promise<string | null> {
		this.#open();
		if (!this.#pages.has(id)) await this.renew();
		return this.#pages.get(id)?.page ?? null;
	}

	channels(): AlwaysOn[] {
		return this.#kept?.channels ?? [];
	}

	/** (With no schedule at all it can't tell.) */
	lists(id: number): boolean {
		this.#open();
		return !this.#kept || this.channels().some((c) => c.id === id) || this.#kept.games.some((g) => g.channels.some((c) => c.id === id) && current(g));
	}

	waiting = () => Boolean(this.#asking && !this.#kept?.games.some(current));

	state = () => ({ trouble: this.trouble, games: this.#kept?.games.filter(current).length ?? 0, scheduleAt: this.#kept?.at ?? null });

	#open() {
		if (this.#opened) return;
		this.#opened = true;
		try {
			const kept = getOrderCache(this.#key);
			// (Before 2026-12-24 some sites' were only the games.)
			const read = (Array.isArray(kept?.value) ? { games: kept.value } : kept?.value) as Read | undefined;
			if (kept && read?.games?.length) this.#take(read, kept.at);
		} catch {}
	}

	#take({ games, channels = [], pages = [] }: Read, at: number) {
		this.#kept = { at, games, channels };
		for (const [id, page] of pages) this.#pages.set(id, { page, seen: at });
		for (const [id, { seen }] of this.#pages) if (seen < at - DAY) this.#pages.delete(id);
	}
}

/** Channels' playlists, each asked for again shortly before its token runs out. */
export class LiveLinks {
	#look: (id: number, kept?: LiveLink) => Promise<LiveLink | null>;
	#links = new Map<number, LiveLink>();
	#asking = new Map<number, Promise<LiveLink | null>>();
	#missed = new Map<number, number>();
	#epochs = new Map<number, number>();

	constructor(look: (id: number, kept?: LiveLink) => Promise<LiveLink | null>) {
		this.#look = look;
	}

	async get(id: number, fresh = false): Promise<LiveLink | null> {
		const kept = this.#links.get(id);
		const left = kept ? kept.until - Date.now() : 0;
		if (kept && !fresh && left > 5000) {
			if (left < 40_000) void this.#ask(id);
			return kept;
		}
		const last = kept && left > 0 ? kept : null;
		// A look that finds nothing takes 15 to 25 s: not again for every request right behind it.
		if (!fresh && Date.now() - (this.#missed.get(id) ?? 0) < 10_000) return last;
		return (await this.#ask(id)) ?? last;
	}

	forget(id: number) {
		this.#links.delete(id);
		this.#missed.delete(id);
		this.#epochs.set(id, (this.#epochs.get(id) ?? 0) + 1);
		this.#asking.delete(id);
	}

	/** One look at a time for a channel, however many screens want it. */
	#ask(id: number): Promise<LiveLink | null> {
		const asking = this.#asking.get(id);
		if (asking) return asking;
		const epoch = this.#epochs.get(id) ?? 0;
		let look: Promise<LiveLink | null>;
		look = this.#look(id, this.#links.get(id))
			.catch(() => null)
			.then((link) => {
				// A forget during this look invalidates it: never put the old link back.
				if ((this.#epochs.get(id) ?? 0) !== epoch) return link;
				if (link) {
					this.#links.set(id, link);
					this.#missed.delete(id);
				} else this.#missed.set(id, Date.now());
				return link;
			})
			.finally(() => { if (this.#asking.get(id) === look) this.#asking.delete(id); });
		this.#asking.set(id, look);
		return look;
	}
}

/** What a page's player asked for, as a link. Its address says until when it's good ("?t=<seconds>"), else it's two minutes. */
export function capturedLink(found: { url: string; headers?: Record<string, string> }): LiveLink {
	const until = Number(/[?&][te]=(\d+)/.exec(found.url)?.[1]) * 1000;
	return { url: found.url, headers: { 'User-Agent': UA, ...found.headers }, until: until > Date.now() ? until : Date.now() + 2 * MINUTE };
}

/** Numbers for a site's channels, made from what it calls them: the same ones every time. */
function numbers(from: number, size: number) {
	const names = new Map<number, string>();
	const pages = new Map<number, string>();
	const number = (name: string, page: string) => {
		let hash = 0;
		for (let i = 0; i < name.length; i++) hash = (Math.imul(31, hash) + name.charCodeAt(i)) | 0;
		let id = from + ((hash >>> 0) % size);
		// Two that come out the same: the second gets the next one.
		while ((names.get(id) ?? name) !== name) id = from + ((id - from + 1) % size);
		names.set(id, name);
		pages.set(id, page);
		return id;
	};
	return { number, pages };
}

/** A site that has a page of its own for each of a game's channels (all but DaddyLive). */
export function gameSite(site: {
	name: string;
	/** What its schedule is kept under. */
	key: string;
	/** Its channels' numbers: `size` of them from `from`. Not to be changed, saved channels and learned picks go by them. */
	from: number;
	size: number;
	/** Its games. `number(<what the site calls a channel>, <its page>)` gives the channel its number. */
	read: (number: (name: string, page: string) => number, before: LiveGame[]) => Promise<{ games: LiveGame[]; channels?: AlwaysOn[] }>;
	/** Where the page's player is, when it isn't the page itself. */
	player?: (page: string) => Promise<string | null>;
	/** The page the player is opened from: this one, or its own site's front page. */
	referrer?: string;
	pieces?: Record<string, string>;
}): LiveSite {
	const schedule = new KeptSchedule(site.key, async (before) => {
		const { number, pages } = numbers(site.from, site.size);
		const read = await site.read(number, before);
		return { ...read, pages: [...pages] };
	});
	const links = new LiveLinks(async (id) => {
		const page = await schedule.page(id);
		const player = page && site.player ? await site.player(page) : page;
		if (!player) return null;
		const found = await electronLiveCapture(player, site.referrer ?? `${new URL(player).origin}/`);
		return found?.url ? { ...capturedLink(found), ...(site.pieces && { pieces: site.pieces }) } : null;
	});
	return {
		name: site.name,
		has: (id) => id >= site.from && id < site.from + site.size,
		games: (wait) => schedule.games(wait),
		waiting: schedule.waiting,
		channels: async () => schedule.channels(),
		lists: (id) => schedule.lists(id),
		link: (id, fresh) => links.get(id, fresh),
		trouble: (id) => links.forget(id),
		state: schedule.state
	};
}
