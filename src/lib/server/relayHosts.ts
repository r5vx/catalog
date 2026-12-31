/**
 * The video servers Catalog's relay (/api/watch/relay) may fetch from, beyond the fixed ones:
 * servers a source handed us a link to (7Movies' H.264 copies now come from
 * edge.reelvault.click, which the relay refused, so they "could not be played" — SVU S28E2,
 * Madagascar), and the servers named inside a playlist from one of those. Each remembers which
 * source it's for, since that decides the headers it's asked with. Kept while Catalog runs.
 */
export type RelayKind = 'vidrift' | 'rigel' | 'aniwave' | 'movy' | 'live' | 'hianime' | 'vidfast' | 'addon' | 'febbox' | 'allanime' | 'kaa' | 'xumo' | 'plex' | 'pluto' | 'rive' | 'vixsrc' | 'hydrahd' | 'anipm' | 'animesuge' | 'loc' | 'nfb' | 'arte' | 'flixcloud' | 'animegg' | 'tubi' | 'archive';

const hosts = new Map<string, RelayKind>();
// A shared CDN may need a different Referer for each provider. Only use a
// copy's provider if that provider has actually supplied this HTTPS host.
const providers = new Map<string, Set<RelayKind>>();
/** Live TV's servers: the headers its player asked them with (sources/daddylive.ts). */
const liveHeaders = new Map<string, Record<string, string>>();

/** A live channel's server, and the headers its pieces are asked with. */
export function trustLiveHost(address: string | URL, headers: Record<string, string>): void {
	try {
		const url = typeof address === 'string' ? new URL(address) : address;
		if (url.protocol !== 'https:') return;
		hosts.set(url.host, 'live');
		liveHeaders.set(url.host, headers);
	} catch {}
}

export const liveHeadersFor = (url: URL): Record<string, string> => liveHeaders.get(url.host) ?? {};

/** A Stremio addon's video server (sources/addons.ts), and the headers the addon said to ask it with. */
const addonHeaders = new Map<string, Record<string, string>>();
export function trustAddonHost(address: string | URL, headers: Record<string, string>): void {
	try {
		const url = typeof address === 'string' ? new URL(address) : address;
		if (url.protocol !== 'https:') return;
		hosts.set(url.host, 'addon');
		addonHeaders.set(url.host, headers);
	} catch {}
}
export const addonHeadersFor = (url: URL): Record<string, string> => addonHeaders.get(url.host) ?? {};

export function trustVideoHost(address: string | URL, kind: RelayKind): void {
	try {
		const url = typeof address === 'string' ? new URL(address) : address;
		if (url.protocol !== 'https:') return;
		hosts.set(url.host, kind);
		const seen = providers.get(url.host) ?? new Set<RelayKind>();
		seen.add(kind);
		providers.set(url.host, seen);
	} catch {}
}

/** Febbox's video servers (Showbox): a TV asks for the piece it waits on through here (fetchAhead.ts). */
const FEBBOX_VIDEO = /(^|\.)shegu\.net$/i;

export function trustedVideoHost(url: URL, copy = ''): RelayKind | null {
	if (url.protocol !== 'https:') return null;
	const known = hosts.get(url.host);
	// Rigel's host must be asked with no Referer, whichever copy is playing.
	if (known === 'rigel') return 'rigel';
	if (copy) {
		const provider = copy.split(':', 1)[0] as RelayKind;
		if (providers.get(url.host)?.has(provider)) return provider;
	}
	return known ?? (FEBBOX_VIDEO.test(url.hostname) ? 'febbox' : null);
}
