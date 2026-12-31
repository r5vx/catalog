import { nativeCopy } from '../sourceFallback';
/**
 * The playlist address for one copy of a video, by its share key and file number: what the player
 * asks /api/watch/stream for, and what a download (downloads.ts) starts from. Another source's
 * copy (Aniwave, 7Movies, Movy) comes back as a relay address on this server ("/api/watch/relay…");
 * Showbox's is Febbox's own.
 */
import { getStreamUrl, heldTo360p, invalidateStreamCache } from './showbox';
import { readSettings } from './settings';
import { aniwaveStream, parseAniwaveShareKey } from './sources/aniwave';
import { parseVidriftShareKey, vidriftPlayback } from './sources/vidrift';
import { movyCopyName, movyStream, parseMovyShareKey } from './sources/movy';
import { hianimeStream, parseHianimeShareKey } from './sources/hianime';
import { vidfastStream, parseVidfastShareKey } from './sources/vidfast';
import { riveStream, parseRiveShareKey } from './sources/rive';
import { vixsrcStream, parseVixsrcShareKey } from './sources/vixsrc';
import { anipmStream, parseAnipmShareKey } from './sources/anipm';
import { animesugeStream, parseAnimesugeShareKey } from './sources/animesuge';
import { xumoStream, parseXumoShareKey } from './sources/xumo';
import { archiveStream } from './sources/archive';
import { discoveredArchiveStream } from './sources/freeFilms';
import { locStream } from './sources/libraryOfCongress';
import { nfbStream, parseNfbShareKey } from './sources/nfb';
import { arteStream, parseArteShareKey } from './sources/arte';
import { hydrahdStream, parseHydrahdShareKey } from './sources/hydrahd';
import { tubiStream, parseTubiShareKey } from './sources/tubi';
import { plexStream, parsePlexShareKey } from './sources/plex';
import { plutoStream, parsePlutoShareKey } from './sources/pluto';
import { nothingFrom } from './reachable';
import { debridStream, parseDebridShareKey } from './sources/debrid';
import { addonStream, parseAddonShareKey } from './sources/addons';
import { nyaaStream, parseNyaaShareKey } from './sources/nyaa';
import { channelStream, parseChannelShareKey } from './sources/channels';
import { animeggStream } from './sources/animegg';
import { parseAnimeggShareKey, parseAnimeggSeriesKey } from '../animegg';
import { parseAllanimeShareKey } from './sources/allanime';
import { fanymeStream, parseFanymeShareKey } from './sources/fanyme';
import { anidreamStream, parseAnidreamShareKey } from './sources/anidream';
import { kaaStream, parseKaaShareKey } from './sources/kickassanime';
import { trustVideoHost } from './relayHosts';

/**
 * `ahead`: asked by the computer's own player (not a TV or phone, whose Showbox video would then
 * cross the house's Wi-Fi twice). Showbox's copy then comes through the relay, named as a copy, so
 * it's downloaded ahead onto this computer (episodeDownloads.ts): all of it and the next episode
 * while Febbox's allowance has room, else a good way past the spot. (It depended on the room being
 * known at that moment, and played straight from Febbox when it wasn't: Wonder Man S1E4 started
 * that way, 2026-12-14, so nothing of it or of the next episode was downloaded.)
 *
 * `at`: where it will be watched from, for a YouTube copy, which is kept from there on.
 */
export async function streamLink(shareKey: string, fid: number, refresh = false, ahead = false, at = 0): Promise<{ url: string; debug?: string }> {
	if (!nativeCopy({ shareKey })) return { url: '', debug: 'Site player only' };
	const result = await resolveStreamLink(shareKey, fid, refresh, ahead, at);
	// Automatically attach `copy=` to every relayed HLS stream (current & future sources) so
	// episodeDownloads.ts pre-downloads segments ahead onto disk for fast startup and seeking.
	if (
		result.url &&
		result.url.startsWith('/api/watch/relay?') &&
		!result.url.includes('&copy=') &&
		!result.url.includes('&direct=1') &&
		/^[a-z0-9_-]+:/i.test(shareKey) &&
		!shareKey.startsWith('debrid:') &&
		// (The Library of Congress gives so much in all, however many pieces are asked for at once.)
		!shareKey.startsWith('loc:')
	) {
		result.url += `&copy=${encodeURIComponent(shareKey)}`;
	}
	return result;
}

/**
 * Whether an address is an HLS playlist. Most end in .m3u8, but Rive's CORS player uses `/m3u8?url=...`
 * with no dot; treating that as a direct file sent the playlist to <video> and it failed with
 * DEMUXER_ERROR_DETECTED_HLS (report 328).
 */
function isHlsAddress(address: string): boolean {
	// (Same shapes 7Movies' player calls playlists: /index-..., /master_..., /playlist-... count too,
	// but a URL ending in a video file extension like /index-abc.mp4 is a direct video.)
	if (/\.m3u8(?:[?#]|$)/i.test(address)) return true;
	if (/\.(?:mp4|m4v|webm|mkv|mov|avi|ts)(?:[?#]|$)/i.test(address)) return false;
	if (/\/(?:master|index|playlist)(?:[-_.][^/?#]*)?(?:[?#]|$)/i.test(address)) return true;
	try {
		const pathname = new URL(address).pathname.toLowerCase();
		if (pathname.endsWith('.m3u8') || /(^|\/)(m3u8|master|playlist|index)$/.test(pathname)) return true;
	} catch {}
	return false;
}

async function resolveStreamLink(shareKey: string, fid: number, refresh: boolean, ahead: boolean, at: number): Promise<{ url: string; debug?: string }> {
	if (shareKey.startsWith('archive:')) return { url: archiveStream(shareKey, fid) || discoveredArchiveStream(shareKey, fid) };
	// The Library of Congress (sources/libraryOfCongress.ts): its MP4, or its playlist through the relay.
	if (shareKey.startsWith('loc:')) {
		const url = await locStream(shareKey, refresh);
		return url ? { url } : { url: '', debug: await nothingFrom('Library of Congress', 'The Library of Congress no longer has this') };
	}
	if (parseNfbShareKey(shareKey)) {
		const url = await nfbStream(shareKey, refresh);
		if (url) {
			trustVideoHost(url, 'nfb');
			return { url: `/api/watch/relay?u=${encodeURIComponent(url)}` };
		}
		return { url: '', debug: await nothingFrom('NFB', "NFB couldn't play this right now") };
	}
	if (parseArteShareKey(shareKey)) {
		const url = await arteStream(shareKey, refresh);
		if (url) {
			trustVideoHost(url, 'arte');
			return { url: `/api/watch/relay?u=${encodeURIComponent(url)}` };
		}
		return { url: '', debug: await nothingFrom('ARTE', "ARTE couldn't play this right now") };
	}
	// Another source's file: its share key says which show, episode and version. Its video
	// comes through Catalog's relay, so it plays anywhere Catalog does (phone and TV too).
	const aniwave = parseAniwaveShareKey(shareKey);
	if (aniwave) {
		const stream = await aniwaveStream(aniwave.id, aniwave.episode, aniwave.kind, refresh);
		if (!stream) return { url: '', debug: await nothingFrom('Aniwave', 'Aniwave has no server for this version right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(stream.url)}` };
	}

	// HiAnime: asked by MyAnimeList number and episode; its video comes through the relay.
	const hianime = parseHianimeShareKey(shareKey);
	if (hianime) {
		const stream = await hianimeStream(hianime.mal, hianime.episode, hianime.kind, refresh);
		if (!stream) return { url: '', debug: await nothingFrom('HiAnime', 'HiAnime has nothing for this version right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(stream.url)}` };
	}

	// 7Movies: its playlist comes through the relay too (the video pieces mostly don't). It and
	// Movy say which copy they are (`copy`), as their episodes are downloaded ahead by that name.
	if (parseVidriftShareKey(shareKey)) {
		const found = await vidriftPlayback(shareKey, refresh);
		if (!found) return { url: '', debug: await nothingFrom('7Movies', '7Movies has nothing for this right now') };
		// BigBang pieces must not share storage with the old Atlas H.264 pieces: Atlas wrapped TS in
		// PNGs and left WebP placeholders, which the player can't read (reports 247, 259).
		const copyName = shareKey + (found.provider === 'bigbang' ? '~bb' : found.provider === 'rigel' ? '~rg' : '');
		// Rigel hands out a plain MP4: the player must not feed it to hls.js. It goes through the
		// relay (which asks without a Referer, as Rigel's host requires).
		const direct = found.direct ?? !isHlsAddress(found.url);
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}&copy=${encodeURIComponent(copyName)}${direct ? '&direct=1' : ''}` };
	}

	// Movy: found by its own API (sources/movy.ts); played through the relay.
	if (parseMovyShareKey(shareKey)) {
		const playlist = await movyStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('Movy', 'Movy has nothing for this right now') };
		// Movy's page now hands out a DASH manifest for some titles (VP9/Opus WebM). The relay
		// rewrites that manifest's URLs back through itself; the player sees `dash=1` and uses
		// dash.js instead of hls.js. HLS from Movy keeps its old path. Its servers' plain MP4s
		// (Mixdrop/Streamwish) are played as plain media, not fed to hls.js either.
		const dash = /\.mpd(?:$|[?#])/i.test(playlist) || /[?&]dash=1(?:&|$)/i.test(playlist);
		const direct = !dash && !isHlsAddress(playlist);
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}&copy=${encodeURIComponent(movyCopyName(shareKey))}${dash ? '&dash=1' : ''}${direct ? '&direct=1' : ''}` };
	}

	// Vidfast: found by its own page, out of sight (sources/vidfast.ts); played through the relay.
	if (parseVidfastShareKey(shareKey)) {
		const playlist = await vidfastStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('Vidfast', 'Vidfast has nothing for this right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}` };
	}

	// Rive: found by its own page, out of sight (sources/rive.ts); played through the relay.
	if (parseRiveShareKey(shareKey)) {
		const playlist = await riveStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('Rive', 'Rive has nothing for this right now') };
		// Rive now also hands out whole MP4 files (its CORS proxy answers a byte range); those
		// must not be fed to hls.js. A playlist still goes through the relay as before.
		const direct = !isHlsAddress(playlist);
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}${direct ? '&direct=1' : ''}` };
	}

	// Vixsrc: found by its own page, out of sight (sources/vixsrc.ts); played through the relay.
	if (parseVixsrcShareKey(shareKey)) {
		const playlist = await vixsrcStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('Vixsrc', 'Vixsrc has nothing for this right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}` };
	}

	// HydraHD: embed servers picked from its AJAX endpoint, played through the relay.
	if (parseHydrahdShareKey(shareKey)) {
		const playlist = await hydrahdStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('HydraHD', 'HydraHD did not return a readable playlist in time') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}` };
	}

	// Xumo Play (sources/xumo.ts): its own plain playlist, through the relay.
	if (parseXumoShareKey(shareKey)) {
		const found = await xumoStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Xumo Play', found.why) };
		return { url: found.url };
	}

	// Tubi (sources/tubi.ts): plain HLS only (DRM titles skipped — BuyDRM rejects Electron's CDM).
	// Through the relay like the other sources: its pieces are byte ranges of one file, and on a Fire
	// TV the WebView's interception of outside requests turned those into the wrong bytes (report
	// #333), while a TV asking the computer to hear its sound track needs a playlist on this computer.
	if (parseTubiShareKey(shareKey)) {
		const found = await tubiStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Tubi', found.why) };
		trustVideoHost(found.url, 'tubi');
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}` };
	}

	// Plex free movies & shows (sources/plex.ts): anonymous HLS playlist, through the relay.
	if (parsePlexShareKey(shareKey)) {
		const found = await plexStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Plex', found.why) };
		return { url: found.url };
	}

	// Pluto TV on demand (sources/pluto.ts): anonymous HLS playlist, through the relay.
	if (parsePlutoShareKey(shareKey)) {
		const found = await plutoStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Pluto TV', found.why) };
		return { url: found.url };
	}

	// A debrid service (sources/debrid.ts): a direct link to the file, played as it is.
	if (parseDebridShareKey(shareKey)) {
		const found = await debridStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: found.why };
		return { url: found.url, debug: found.name };
	}

	// A Stremio addon (sources/addons.ts): a plain file as it is, or a playlist through the relay.
	if (parseAddonShareKey(shareKey)) {
		const found = await addonStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: found.why };
		return { url: found.url, debug: found.name };
	}

	// Nyaa (sources/nyaa.ts): the file's link from the debrid service, played directly.
	if (parseNyaaShareKey(shareKey)) {
		const found = await nyaaStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: found.why };
		return { url: found.url, debug: found.name };
	}

	// A trusted channel's video (sources/channels.ts): kept by the desktop app's hidden YouTube window, as HLS.
	if (parseChannelShareKey(shareKey)) {
		const found = await channelStream(shareKey, at);
		if (!found.url) return { url: '', debug: found.why };
		return { url: found.url };
	}

	// Animegg: the embed's direct MP4, asked with Animegg's own Referer/Origin through the relay.
	if (parseAnimeggShareKey(shareKey) || parseAnimeggSeriesKey(shareKey)) {
		const found = await animeggStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Animegg', found.why ?? "Animegg couldn't play this right now") };
		trustVideoHost(found.url, 'animegg');
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}&direct=1` };
	}

	// AllAnime is disabled while allmanga.to is down. Old cached/library copies fail quickly rather
	// than falling through to Showbox's default handler.
	if (parseAllanimeShareKey(shareKey)) {
		return { url: '', debug: 'AllAnime is no longer available' };
	}

	// Fanyme (sources/fanyme.ts): FlixCloud embed loaded in a hidden window, HLS intercepted.
	if (parseFanymeShareKey(shareKey)) {
		const found = await fanymeStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Fanyme', found.why) };
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}${found.key ? `&fk=${encodeURIComponent(found.key)}` : ''}` };
	}

	// AniDream: direct FlixCloud HLS from its server functions, no embed window or `fk` transform.
	if (parseAnidreamShareKey(shareKey)) {
		const found = await anidreamStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('AniDream', found.why) };
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}` };
	}

	// KickAssAnime (sources/kickassanime.ts): open JSON API + direct HLS through the relay.
	if (parseKaaShareKey(shareKey)) {
		const found = await kaaStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('KickAssAnime', found.why) };
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}` };
	}

	// AniPM (sources/anipm.ts): JSON API + hidden embed HLS capture through the relay.
	if (parseAnipmShareKey(shareKey)) {
		const found = await anipmStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('AniPM', found.why) };
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}` };
	}

	// AnimeSuge (sources/animesuge.ts): AJAX API + hidden embed HLS capture through the relay.
	if (parseAnimesugeShareKey(shareKey)) {
		const found = await animesugeStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('AnimeSuge', found.why) };
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}` };
	}

	const { febboxToken } = readSettings();
	if (!febboxToken) return { url: '' };

	if (refresh) invalidateStreamCache(fid);

	const result = await getStreamUrl(shareKey, fid, febboxToken);
	const url = result.url ?? '';
	// (Not one Febbox holds to 360p, the allowance used up: its pieces would be kept as the real copy's.)
	if (ahead && fid > 0 && url.startsWith('https:') && url.includes('.m3u8') && !heldTo360p(url)) {
		trustVideoHost(url, 'febbox');
		return { url: `/api/watch/relay?u=${encodeURIComponent(url)}&copy=${encodeURIComponent(`showbox:${fid}`)}`, debug: result.debug };
	}
	return { url, debug: result.debug };
}
