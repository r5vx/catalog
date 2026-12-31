import { json } from '@sveltejs/kit';
import { requireOwner } from '$lib/server/ownerSession';
import { savedAddons } from '$lib/server/sources/addons';
import { SITES } from '$lib/server/reachable';
import { ANIPM_DOMAINS } from '$lib/server/sources/anipm';
import type { RequestHandler } from './$types';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

type Expect = 'json' | 'text' | 'html' | 'any';
interface ProbeSpec {
	id: string;
	name: string;
	url: string;
	expect?: Expect;
	contains?: string;
	headers?: Record<string, string>;
	acceptCodes?: number[];
	/** How long it may take, in ms (7 seconds unless it says). */
	timeout?: number;
}

/**
 * Deeper probes for sources whose real API can break, get parked, or return HTML even when
 * `/robots.txt` still answers 200. Everything else falls back to `SITES` with parked-domain checks.
 */
const DEEP_PROBES: Record<string, Omit<ProbeSpec, 'id' | 'name'>> = {
	'7Movies': {
		// Its API refuses plain server requests even while the player page works; test the page.
		url: 'https://embed.vidrift.net/embed2/play',
		expect: 'html'
	},
	// Aniwave disabled while aniwaves.ru is down/parked — uncomment if it returns.
	// Aniwave: {
	// 	url: 'https://aniwaves.ru/ajax/anime/search?keyword=naruto',
	// 	expect: 'json',
	// 	headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://aniwaves.ru/' }
	// },
	HiAnime: {
		url: 'https://zokoanime.video/stream/mal/20/1/sub',
		expect: 'html',
		contains: 'window.__P='
	},
	AniPM: {
		url: 'https://anipm.pk/api/anime/search?q=naruto',
		expect: 'json',
		headers: { Accept: 'application/json', Referer: 'https://anipm.pk/' }
	},
	Fanyme: {
		url: 'https://fanyme.net/catalog/all?search=Haibane%20Renmei',
		expect: 'html',
		contains: '/anime/haibane-renmei-387'
	},
	Animegg: {
		url: 'https://www.animegg.org/series/yokohama-kaidashi-kikou',
		expect: 'html',
		contains: 'yokohama-kaidashi-kikou-episode-1',
		// Animegg's pages often take 8–25 s (Cloudflare), longer than the default probe wait.
		timeout: 40_000
	},
	AnimeSuge: {
		url: 'https://animesuge.cz/ajax/anime/search?keyword=naruto',
		expect: 'json',
		headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://animesuge.cz/' }
	},
	KickAssAnime: {
		url: 'https://kaa.al/api/show/naruto-f3cf',
		expect: 'json',
		headers: { Accept: 'application/json', Origin: 'https://kaa.al', Referer: 'https://kaa.al/' }
	},
	Plex: {
		url: 'https://plex.tv/api/v2/ping',
		expect: 'json',
		headers: { Accept: 'application/json', 'X-Plex-Client-Identifier': 'catalog-health' },
		acceptCodes: [401]
	},
	'Pluto TV': {
		url: 'https://api.pluto.tv/v2/channels.json',
		expect: 'json'
	},
	'Xumo Play': {
		url: 'https://valencia-app-mds.xumo.com/v2/proxy/channels/list/10006.json',
		expect: 'json'
	},
	'Library of Congress': {
		// A film's picture, on the server its videos come from (Cicada, 1939).
		url: 'https://tile.loc.gov/storage-services/service/mbrs/ntscrm/02757922/02757922.gif',
		expect: 'any'
	},
	NFB: {
		// A film's player page, which its video comes from. (Its API was asked before: it answered, so NFB
		// was "Healthy" while every page of its site was down and nothing of it played, 2026-12-14.)
		url: 'https://www.nfb.ca/film/neighbours_voisins/embed/player/',
		expect: 'html',
		timeout: 12_000
	},
	ARTE: {
		url: 'https://api-cdn.arte.tv/api/emac/v4/en/web/pages/SER/',
		expect: 'json',
		contains: '"code":"SER"'
	},
	Showbox: {
		url: 'https://www.showbox.media/search?keyword=shrek',
		expect: 'html'
	},
	StreamFree: {
		// Its mirrors rotate (listed at strmfree.link); the old .top domain is gone.
		url: 'https://strmfree.pk/streams',
		expect: 'json'
	},
	'Weeb Central': {
		url: 'https://weebcentral.com/search/data?text=one+piece',
		expect: 'html',
		contains: 'weebcentral.com/series/'
	},
	MangaDot: {
		url: 'https://mangadot.net/search?q=one+piece',
		expect: 'html'
	},
	Toonkotsu: {
		url: 'https://toonkotsu.com/browse?q=one+piece',
		expect: 'html'
	},
	MangaDex: {
		// MangaDex blocks browser User-Agents with a bot challenge; its own UA works.
		url: 'https://api.mangadex.org/manga?limit=1',
		expect: 'json',
		headers: { 'User-Agent': 'Catalog/1.0 (+https://github.com/r5vx/catalog)', Accept: 'application/json' }
	},
	Atsumaru: {
		url: 'https://atsu.moe/collections/manga/documents/search?q=one+piece&query_by=title&filter_by=isAdult%3A%3Dfalse&per_page=24',
		expect: 'json',
		headers: { Accept: 'application/json', Referer: 'https://atsu.moe/' }
	}
};

const PARKED_RE =
	/<title>\s*Redirecting\.\.\.\s*<\/title>|ad-overlay|prebid-wrapper|domain\s+(?:is\s+)?for\s+sale|buy\s+this\s+domain|sedoparking|bodis\.com|hugedomains|afternic|parkingcrew|domainmarket/i;
const CF_RE = /<title>\s*Just a moment\.\.\.\s*<\/title>|Attention Required!\s*\|\s*Cloudflare|cf-browser-verification/i;

function errorReason(err: unknown): string {
	const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
	const code = cause?.code ?? (err as { code?: string; name?: string })?.code ?? (err as { name?: string })?.name ?? '';
	if (/CERT|TLS|SSL/i.test(code)) return `TLS certificate error (${code})`;
	if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Domain not found (DNS)';
	if (code === 'ECONNRESET') return 'Connection reset';
	if (code === 'ECONNREFUSED') return 'Connection refused';
	if (code === 'TimeoutError' || code === 'AbortError') return 'Timed out';
	return cause?.message || (err instanceof Error ? err.message : 'Network error');
}

export interface HealthResult {
	id: string;
	name: string;
	status: string;
	level: 'ok' | 'warn' | 'bad';
	detail: string;
	code: number;
	ms: number;
}

async function probe(spec: ProbeSpec): Promise<HealthResult> {
	const start = Date.now();
	const expect: Expect = spec.expect ?? (spec.url.endsWith('/robots.txt') ? 'text' : spec.url.endsWith('.json') ? 'json' : 'any');
	try {
		const response = await fetch(spec.url, {
			redirect: 'follow',
			headers: { 'User-Agent': UA, ...spec.headers },
			signal: AbortSignal.timeout(spec.timeout ?? 7000)
		});
		const code = response.status;
		const ct = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
		const full = await response.text();
		const body = full.slice(0, 6000);
		const ms = Date.now() - start;

		if (response.headers.get('cf-mitigated') === 'challenge' || CF_RE.test(body)) {
			return { id: spec.id, name: spec.name, status: 'Cloudflare check', level: 'warn', detail: `HTTP ${code} challenge page`, code, ms };
		}
		if (PARKED_RE.test(body)) {
			return { id: spec.id, name: spec.name, status: 'Parked / broken', level: 'bad', detail: 'Domain appears parked or redirecting to ads', code, ms };
		}
		if (code === 401 || code === 403 || code === 429) {
			if (spec.acceptCodes?.includes(code)) {
				return { id: spec.id, name: spec.name, status: 'Healthy', level: 'ok', detail: `API alive (${code})`, code, ms };
			}
			return { id: spec.id, name: spec.name, status: 'Access limited', level: 'warn', detail: `HTTP ${code}`, code, ms };
		}
		if (code >= 500) {
			return { id: spec.id, name: spec.name, status: 'Server error', level: 'bad', detail: `HTTP ${code}`, code, ms };
		}
		if (code >= 400) {
			if (spec.acceptCodes?.includes(code)) {
				return { id: spec.id, name: spec.name, status: 'Healthy', level: 'ok', detail: `API alive (${code})`, code, ms };
			}
			return { id: spec.id, name: spec.name, status: 'Endpoint error', level: 'bad', detail: `HTTP ${code}`, code, ms };
		}
		if (expect === 'json') {
			if (ct.includes('html') || /^\s*<!doctype|^\s*<html/i.test(body)) {
				return { id: spec.id, name: spec.name, status: 'Parked / broken', level: 'bad', detail: 'Returned HTML instead of JSON', code, ms };
			}
			try {
				JSON.parse(body);
			} catch {
				// Body may have been sliced at 6 KB — only flag if it doesn't even start like JSON.
				if (!/^\s*[\[{]/.test(body)) {
					return { id: spec.id, name: spec.name, status: 'Parked / broken', level: 'bad', detail: "Response isn't valid JSON", code, ms };
				}
			}
		} else if (expect === 'text' && ct.includes('html') && /<title>.*(redirect|park|sale|error)/i.test(body)) {
			return { id: spec.id, name: spec.name, status: 'Parked / broken', level: 'bad', detail: 'Returned HTML instead of robots.txt', code, ms };
		}
		if (spec.contains && !full.includes(spec.contains)) {
			return { id: spec.id, name: spec.name, status: 'Broken', level: 'bad', detail: 'Expected player/API data missing', code, ms };
		}
		return { id: spec.id, name: spec.name, status: 'Healthy', level: 'ok', detail: ct || `HTTP ${code}`, code, ms };
	} catch (err) {
		return { id: spec.id, name: spec.name, status: 'Unreachable', level: 'bad', detail: errorReason(err), code: 0, ms: Date.now() - start };
	}
}

async function check() {
	// Aniwave disabled while aniwaves.ru is down/parked — remove filter if it returns.
	const sites: ProbeSpec[] = Object.entries(SITES)
		.filter(([name]) => name !== 'Aniwave')
		.map(([name, url]) => {
			const deep = DEEP_PROBES[name];
			return deep ? { id: name, name, ...deep } : { id: name, name, url };
		});
	for (const addon of savedAddons()) {
		// Check the installed host only; private configuration can be embedded in the path.
		try {
			const url = new URL(addon.base);
			if (url.protocol === 'https:' || url.protocol === 'http:') sites.push({ id: `addon:${addon.key}`, name: `${addon.name} (add-on)`, url: url.origin, expect: 'any' });
		} catch { /* Invalid saved install. */ }
	}
	const results: HealthResult[] = [];
	for (let i = 0; i < sites.length; i += 4) {
		const batch = await Promise.all(
			sites.slice(i, i + 4).map(async (spec) => {
				const res = await probe(spec);
				if (spec.id === 'AniPM' && res.level !== 'ok') {
					for (const mirror of ANIPM_DOMAINS.slice(1)) {
						const alt = await probe({
							...spec,
							url: `${mirror}/api/anime/search?q=naruto`,
							headers: { Accept: 'application/json', Referer: `${mirror}/` }
						});
						if (alt.level === 'ok') {
							return {
								...res,
								status: 'Backup active',
								level: 'warn' as const,
								detail: `anipm.pk down (${res.detail}) — backup ${new URL(mirror).host} healthy`
							};
						}
					}
				}
				return res;
			})
		);
		results.push(...batch);
	}
	// Put broken/warned sources first so problems jump out immediately.
	const order = { bad: 0, warn: 1, ok: 2 };
	results.sort((a, b) => order[a.level] - order[b.level]);
	return { at: Date.now(), results };
}

let pending: ReturnType<typeof check> | undefined;
let last: Awaited<ReturnType<typeof check>> | undefined;
export const POST: RequestHandler = async ({ cookies }) => {
	requireOwner(cookies);
	if (!last || Date.now() - last.at >= 30_000) {
		pending ??= check().finally(() => { pending = undefined; });
		last = await pending;
	}
	return json(last, { headers: { 'cache-control': 'no-store' } });
};
