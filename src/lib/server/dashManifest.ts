/**
 * DASH manifests (Movy's Frieren copies, 2026-12-16).
 *
 * Movy's player now picks DASH on some servers: an MPD listing VP9/Opus WebM
 * representations and separate audio sets (Japanese original + Russian dubs for Frieren).
 * Catalog's hls.js cannot read that. The relay rewrites the manifest's two BaseURLs and every
 * SegmentTemplate initialization/media address back through itself (leaving `$Number$` for
 * dash.js to substitute), then the web player plays it with dash.js. The same parsed facts give
 * the copy's length and Mbps without downloading any video.
 */

/** True for a relay URL marked DASH (`&dash=1`) or a direct `.mpd` address. */
export function isDashUrl(url: string): boolean {
	return /[?&]dash=1(?:&|$)/.test(url) || /\.mpd(?:$|[?#])/i.test(url);
}

function decodeEntity(text: string): string {
	return text
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>');
}

function encodeAttribute(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** Keep DASH's `$Number$`-style placeholders literal while the rest of an address is encoded. */
function keepTemplates(encoded: string): string {
	return encoded.replace(/%24(Number|Time|Bandwidth|RepresentationID|SubNumber)%24/gi, (_, name: string) => `$${name}$`);
}

/**
 * Point every URL in a DASH manifest back through Catalog's relay. `wrap` receives an absolute
 * upstream URL and returns the address the player should ask (normally /api/watch/relay?u=...).
 */
export function rewriteDashManifest(xml: string, base: URL, wrap: (full: URL) => string): string {
	const bases = [...xml.matchAll(/<BaseURL>([^<]*)<\/BaseURL>/g)].map((m) => decodeEntity(m[1]));
	// SegmentTemplate addresses resolve against an adaptation set's BaseURL, else the MPD's first
	// BaseURL. Movy's manifest has two top-level BaseURLs that both answer; use the first for
	// resolving the addresses, then rewrite every BaseURL as well.
	const mediaBase = bases.length ? new URL(bases[0], base) : base;
	const resolve = (address: string) => new URL(decodeEntity(address), mediaBase);
	let out = xml.replace(/<BaseURL>([^<]*)<\/BaseURL>/g, (_, value: string) => {
		const full = new URL(decodeEntity(value), base);
		return `<BaseURL>${encodeAttribute(wrap(full))}</BaseURL>`;
	});
	out = out.replace(/(\b(?:initialization|media)=")([^"]*)(")/g, (_, before: string, value: string, after: string) => {
		const wrapped = keepTemplates(wrap(resolve(value)));
		return `${before}${encodeAttribute(wrapped)}${after}`;
	});
	return out;
}

/** Seconds from an ISO-8601 duration such as PT1560.874023S (or PT1H2M3.5S). */
export function isoDurationSeconds(value: string): number {
	const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(value.trim());
	if (!m) return 0;
	return (Number(m[1]) || 0) * 86400 + (Number(m[2]) || 0) * 3600 + (Number(m[3]) || 0) * 60 + (Number(m[4]) || 0);
}

function attributes(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of text.matchAll(/([A-Za-z0-9_:-]+)="([^"]*)"/g)) out[m[1]] = decodeEntity(m[2]);
	return out;
}

export type DashFacts = { seconds: number; height: number; mbps: number };

/** Length and the best <=1080p video level's bandwidth from an MPD. Null when it isn't one. */
export function dashFacts(xml: string): DashFacts | null {
	if (!/<MPD[\s>]/i.test(xml)) return null;
	const duration = /mediaPresentationDuration="([^"]+)"/i.exec(xml)?.[1];
	const seconds = duration ? isoDurationSeconds(duration) : 0;
	if (!(seconds > 0)) return null;
	const levels: { height: number; bandwidth: number }[] = [];
	for (const set of xml.matchAll(/<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/g)) {
		const setAttrs = attributes(set[1]);
		if (setAttrs.contentType !== 'video') continue;
		for (const rep of set[2].matchAll(/<Representation\b([^>]*)>/g)) {
			const repAttrs = attributes(rep[1]);
			const bandwidth = Number(repAttrs.bandwidth) || 0;
			const height = Number(repAttrs.height) || 0;
			if (bandwidth > 0) levels.push({ height, bandwidth });
		}
	}
	if (!levels.length) return null;
	const fits = levels.filter((level) => level.height > 0 && level.height <= 1100);
	const pool = fits.length ? fits : levels;
	const best = [...pool].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
	return { seconds, height: best.height, mbps: Math.round((best.bandwidth / 1e6) * 10) / 10 };
}
