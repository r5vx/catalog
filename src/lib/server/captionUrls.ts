/**
 * Stream addresses the hidden caption maker may fetch. Phones and TVs can ask the computer for
 * auto-generated subtitles too, so an address sent by a screen must be an app-relative /api/
 * path or a public http(s) URL: never a local or private-network host.
 */

function blockedHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
	if (!host) return true;
	if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata.google.internal') return true;
	if (host.includes(':')) {
		if (host === '::' || host === '::1') return true;
		return /^(?:fc|fd|fe[89ab]|ff)/.test(host) || host.startsWith('::ffff:');
	}
	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (!v4) return false;
	const parts = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
	if (parts.some((part) => part > 255)) return true;
	const [a, b] = parts;
	return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
		a >= 224;
}

/**
 * The safe address to use, or undefined when it isn't one the caption maker should fetch.
 * `serverHost` is the Host header the screen reached Catalog by: an absolute address back to
 * this Catalog's /api/ paths becomes app-relative (the hidden page runs on this computer).
 */
export function allowedCaptionUrl(value: unknown, local = false, serverHost = ''): string | undefined {
	if (typeof value !== 'string') return undefined;
	const raw = value.trim();
	if (!raw || raw.length > 4096 || /[\u0000-\u001f\u007f\\]/.test(raw)) return undefined;
	if (raw.startsWith('/api/')) {
		try {
			const relative = new URL(raw, 'https://catalog.local');
			return relative.origin === 'https://catalog.local' && relative.pathname.startsWith('/api/') ? raw : undefined;
		} catch {
			return undefined;
		}
	}
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return undefined;
	}
	if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return undefined;
	const selfHost = serverHost.trim().toLowerCase();
	if (selfHost && url.host.toLowerCase() === selfHost && url.pathname.startsWith('/api/')) return url.pathname + url.search;
	if (!local && blockedHost(url.hostname)) return undefined;
	return url.href;
}
