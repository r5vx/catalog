/**
 * TDTChannels (https://www.tdtchannels.com): Spain's public TV/radio channels and an International
 * shelf (news, music and sports channels from many countries), as a public JSON list of direct HLS
 * playlists. It is channels only (no games), so it sits beside the sports sites as an always-on
 * channel list for Spain and International. The list is kept six hours; a channel's playlists are
 * tried in turn when its first server refuses.
 */
import type { AlwaysOn, LiveLink, LiveSite } from '../liveSite';
import { sportOf } from '$lib/live';
import { getOrderCache, saveOrderCache } from '../db/queries';

const SITE = 'https://www.tdtchannels.com';
const LIST = `${SITE}/lists/tv.json`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Referer: `${SITE}/` };
const FROM = 5_000_000;
const SIZE = 1_000_000;
const KEEP_KEY = 'tdt-channels-v1';
const KEEP_MS = 6 * 60 * 60_000;

type Row = { id: number; name: string; country: string; urls: string[] };
let rows: Row[] | null = null;
let updatedAt = 0;
let asking: Promise<Row[]> | null = null;
let triedAt = 0;
let troubleNote = '';
const turns = new Map<number, number>();

function hydrate(): void {
	if (rows) return;
	try {
		const kept = getOrderCache(KEEP_KEY);
		const saved = kept?.value as { rows?: Row[] } | Row[] | undefined;
		const list = Array.isArray(saved) ? saved : saved?.rows;
		if (Array.isArray(list)) {
			const clean = list.filter((row): row is Row =>
				row && typeof row.id === 'number' && row.id >= FROM && row.id < FROM + SIZE && typeof row.name === 'string' &&
				Array.isArray(row.urls) && row.urls.some((url) => typeof url === 'string' && /^https:\/\//i.test(url)));
			if (clean.length) {
				rows = clean;
				updatedAt = kept?.at ?? 0;
			}
		}
	} catch {}
}

function build(json: unknown): Row[] {
	const countries = (json as { countries?: { name?: string; ambits?: { channels?: unknown[] }[] }[] })?.countries ?? [];
	const raw: { key: string; name: string; country: string; urls: string[] }[] = [];
	for (const country of countries) {
		const countryName = country?.name === 'Spain' ? 'Spain' : 'International';
		for (const ambit of country?.ambits ?? []) {
			if (!Array.isArray(ambit?.channels)) continue;
			for (const channel of ambit.channels as { name?: unknown; options?: { format?: unknown; url?: unknown }[] }[]) {
				const name = typeof channel?.name === 'string' ? channel.name.trim() : '';
				if (!name) continue;
				const urls = [...new Set((channel.options ?? [])
					.filter((option) => option?.format === 'm3u8' && typeof option.url === 'string' &&
						/^https:\/\//i.test(option.url) && !/[\[\]]/.test(option.url))
					.map((option) => option.url as string))].slice(0, 6);
				if (!urls.length) continue;
				raw.push({ key: `${countryName}|${name}`, name, country: countryName, urls });
			}
		}
	}
	// Stable id from country+name (not the first URL, which changes): sort by key before resolving
	// rare hash collisions so ids stay the same between refreshes.
	raw.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.urls[0] < b.urls[0] ? -1 : a.urls[0] > b.urls[0] ? 1 : 0));
	const used = new Set<number>();
	const out: Row[] = [];
	for (const row of raw) {
		let hash = 2166136261;
		for (let i = 0; i < row.key.length; i++) hash = Math.imul(hash ^ row.key.charCodeAt(i), 16777619);
		let id = FROM + ((hash >>> 0) % SIZE);
		while (used.has(id)) id = FROM + ((id - FROM + 1) % SIZE);
		used.add(id);
		out.push({ id, name: row.name, country: row.country, urls: row.urls });
	}
	return out.sort((a, b) => a.id - b.id);
}

function refresh(): Promise<Row[]> {
	if (asking) return asking;
	triedAt = Date.now();
	const work = (async (): Promise<Row[]> => {
		try {
			const response = await fetch(LIST, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const next = build(await response.json());
			if (!next.length) throw new Error('no channels in the list');
			rows = next;
			updatedAt = Date.now();
			troubleNote = '';
			saveOrderCache(KEEP_KEY, { rows }, updatedAt);
			return next;
		} catch (error) {
			troubleNote = String((error as Error)?.message ?? error);
			return rows ?? [];
		}
	})();
	asking = work;
	void work.finally(() => { if (asking === work) asking = null; });
	return work;
}

async function ready(): Promise<Row[]> {
	hydrate();
	if (rows && Date.now() - updatedAt < KEEP_MS) return rows;
	if (asking) return asking;
	// (A site that's down isn't asked again by every page: once a minute.)
	if (Date.now() - triedAt < 60_000) return rows ?? [];
	return refresh();
}

function list(id: number): Row | undefined {
	hydrate();
	return (rows ?? []).find((row) => row.id === id);
}

export const tdtChannels: LiveSite = {
	name: 'TDTChannels',
	has: (id) => id >= FROM && id < FROM + SIZE,
	attempts: 6,
	async games() {
		// No schedule: start refreshing the channel list in the background but never hold up a
		// game lookup (or a resumed game) for it.
		if (!rows || Date.now() - updatedAt >= KEEP_MS) void ready();
		return [];
	},
	waiting: () => Boolean(asking && !rows),
	async channels(): Promise<AlwaysOn[]> {
		hydrate();
		if (!rows || Date.now() - updatedAt >= KEEP_MS) {
			const work = ready();
			// With no list yet, wait a moment so the first guide usually includes the channels.
			if (!rows) await Promise.race([work, new Promise<Row[]>((done) => setTimeout(() => done(rows ?? []), 2500).unref?.())]);
		}
		return (rows ?? []).map(({ id, name, country }) => ({ id, name, country, sport: sportOf(name) ?? 'other' }));
	},
	lists(id) {
		hydrate();
		return rows ? rows.some((row) => row.id === id) : id >= FROM && id < FROM + SIZE;
	},
	async link(id, fresh): Promise<LiveLink | null> {
		const row = await Promise.race<Row | undefined>([
			ready().then((): Row | undefined => list(id)),
			new Promise<Row | undefined>((done) => setTimeout(() => done(list(id)), 8000).unref?.())
		]);
		if (!row) return null;
		const turn = turns.get(id) ?? 0;
		const url = row.urls[turn % row.urls.length];
		return { url, headers: HEADERS, until: Date.now() + 10 * 60_000 };
	},
	trouble(id) {
		turns.set(id, (turns.get(id) ?? 0) + 1);
	},
	state: () => ({ trouble: troubleNote, channels: rows?.length ?? 0, updatedAt: updatedAt || null })
};
