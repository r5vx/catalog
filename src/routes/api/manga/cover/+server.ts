import { error } from '@sveltejs/kit';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RequestHandler } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE = /^[a-zA-Z0-9._-]{4,120}$/;
const UA = 'Catalog/1.0';

// Small in-memory LRU cache (~12 MB max for 600 × ~20 KB 256px JPEGs) + tmp disk cache
// so scrolling back/forth or revisiting Browse serves MangaDex covers in < 1 ms.
const memCache = new Map<string, { bytes: Uint8Array; type: string }>();
const MAX_MEM = 600;
const inflight = new Map<string, Promise<{ bytes: Uint8Array; type: string } | null>>();

const DISK_DIR = join(tmpdir(), 'catalog-manga-covers');
try { mkdirSync(DISK_DIR, { recursive: true }); } catch {}

// Cap concurrent upstream fetches to MangaDex's image CDN so fast scrolling
// doesn't open 100 simultaneous TLS sockets and trigger CDN throttling.
const MAX_UPSTREAM = 16;
let activeUpstream = 0;
const upstreamQueue: (() => void)[] = [];

function acquireSlot(): Promise<void> {
	if (activeUpstream < MAX_UPSTREAM) {
		activeUpstream++;
		return Promise.resolve();
	}
	return new Promise((resolve) => upstreamQueue.push(() => { activeUpstream++; resolve(); }));
}
function releaseSlot() {
	activeUpstream--;
	const next = upstreamQueue.shift();
	if (next) next();
}

function putMem(key: string, entry: { bytes: Uint8Array; type: string }) {
	if (memCache.size >= MAX_MEM) memCache.delete(memCache.keys().next().value!);
	memCache.set(key, entry);
}

/**
 * Proxies MangaDex cover thumbnails so browsers/Electron don't get 403 from MangaDex's
 * cross-site Referer / Sec-Fetch-Site hotlink check, with memory + disk caching and
 * pooled upstream concurrency for fast scrolling.
 */
export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id') ?? '';
	const file = url.searchParams.get('file') ?? '';
	const size = url.searchParams.get('size') === '512' ? '512' : '256';
	if (!UUID.test(id) || !FILE.test(file) || file.includes('..')) error(400, 'Invalid cover');

	const key = `${id}_${file}_${size}`;
	const headers = (type: string) => ({
		'content-type': type,
		'cache-control': 'public, max-age=604800, immutable'
	});

	const memHit = memCache.get(key);
	if (memHit) return new Response(Buffer.from(memHit.bytes), { headers: headers(memHit.type) });

	const diskPath = join(DISK_DIR, `${key}.jpg`);
	if (existsSync(diskPath)) {
		try {
			const buf = readFileSync(diskPath);
			if (buf.length > 0) {
				const entry = { bytes: new Uint8Array(buf), type: 'image/jpeg' };
				putMem(key, entry);
				return new Response(buf, { headers: headers(entry.type) });
			}
		} catch {}
	}

	let pending = inflight.get(key);
	if (!pending) {
		pending = (async () => {
			await acquireSlot();
			try {
				const upstream = `https://uploads.mangadex.org/covers/${id}/${file}.${size}.jpg`;
				const res = await fetch(upstream, {
					headers: { 'user-agent': UA },
					signal: AbortSignal.timeout(10_000)
				}).catch(() => null);
				if (!res || !res.ok) return null;
				const type = res.headers.get('content-type') || 'image/jpeg';
				const bytes = new Uint8Array(await res.arrayBuffer());
				if (!bytes.length) return null;
				const entry = { bytes, type };
				putMem(key, entry);
				try { writeFileSync(diskPath, bytes); } catch {}
				return entry;
			} finally {
				releaseSlot();
				inflight.delete(key);
			}
		})();
		inflight.set(key, pending);
	}

	const result = await pending;
	if (!result) error(502, 'Cover unavailable');
	return new Response(Buffer.from(result.bytes), { headers: headers(result.type) });
};
