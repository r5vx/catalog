import dns from 'node:dns';
import { get } from 'node:https';
import { BlockList } from 'node:net';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';

const nonPublic = new BlockList();
for (const [address, bits] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
	['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
	['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
] as const) nonPublic.addSubnet(address, bits);

async function openMedia(url: URL, headers: Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
	if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error('Invalid media address');
	const addresses = await new Promise<dns.LookupAddress[]>((resolve, reject) =>
		dns.lookup(url.hostname, { all: true, family: 4 }, (err, found) => err ? reject(err) : resolve(found)));
	const target = addresses.find(({ address, family }) => family === 4 && !nonPublic.check(address));
	if (!target) throw new Error('Non-public media address');
	// Connect to the checked IP while retaining the provider's original TLS name. Check again on redirects.
	return new Promise((resolve, reject) => {
		const request = get(url, { headers, signal, family: 4, lookup: (_host, _opts, done) => done(null, target.address, 4) }, resolve);
		request.once('error', reject);
		request.setTimeout(25_000, () => request.destroy());
	});
}

export async function directMedia(address: string, request: Request, referer?: string): Promise<Response> {
	const range = request.headers.get('range');
	if (range && !/^bytes=\d+-\d*$|^bytes=-\d+$/.test(range)) return new Response(null, { status: 416 });
	const headers: Record<string, string> = { Accept: 'video/*,audio/*,application/octet-stream' };
	if (range) headers.Range = range;
	if (referer) headers.Referer = referer;
	try {
		let url = new URL(address);
		for (let i = 0; i < 5; i++) {
			const upstream = await openMedia(url, headers, request.signal);
			const status = upstream.statusCode ?? 502;
			const next = upstream.headers.location;
			if ([301, 302, 303, 307, 308].includes(status) && next) {
				upstream.destroy();
				url = new URL(next, url);
				continue;
			}
			const type = upstream.headers['content-type'] ?? '';
			if ((status !== 200 && status !== 206 && status !== 416) ||
				(status !== 416 && !/^(video\/|audio\/|application\/octet-stream\b)/i.test(type))) {
				upstream.destroy();
				break;
			}
			const out = new Headers({
				'Cache-Control': 'private, no-store',
				'X-Content-Type-Options': 'nosniff',
				'Content-Security-Policy': 'sandbox'
			});
			for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
				const value = upstream.headers[name];
				if (typeof value === 'string') out.set(name, value);
			}
			if (status === 416) {
				upstream.destroy();
				out.delete('content-length');
				return new Response(null, { status, headers: out });
			}
			return new Response(Readable.toWeb(upstream) as ReadableStream<Uint8Array>, { status, headers: out });
		}
	} catch {}
	return new Response(null, { status: 502 });
}
