/**
 * The playlist address for one copy of a video, by its share key and file number: what the player
 * asks /api/watch/stream for, and what a download (downloads.ts) starts from. Another source's
 * copy (Aniwave, 7Movies, Movy) comes back as a relay address on this server ("/api/watch/relay…");
 * Showbox's is Febbox's own.
 */
import { getStreamUrl, invalidateStreamCache } from './showbox';
import { readSettings } from './settings';
import { aniwaveStream, parseAniwaveShareKey } from './sources/aniwave';
import { vidriftStream, parseVidriftShareKey } from './sources/vidrift';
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
import { allanimeStream, parseAllanimeShareKey } from './sources/allanime';
import { kaaStream, parseKaaShareKey } from './sources/kickassanime';
import { showboxAheadAllowed } from './showboxDownloadRoom';
import { trustVideoHost } from './relayHosts';

/**
 * `ahead`: asked by the computer's own player (not a TV or phone, whose Showbox video would then
 * cross the house's Wi-Fi twice). Showbox's copy then comes through the relay, named as a copy, so
 * it's downloaded ahead onto this computer (episodeDownloads.ts) while Febbox's allowance has room.
 */
export async function streamLink(shareKey: string, fid: number, refresh = false, ahead = false): Promise<{ url: string; debug?: string }> {
	const result = await resolveStreamLink(shareKey, fid, refresh, ahead);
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

async function resolveStreamLink(shareKey: string, fid: number, refresh = false, ahead = false): Promise<{ url: string; debug?: string }> {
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
		const playlist = await vidriftStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('7Movies', '7Movies has nothing for this right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}&copy=${encodeURIComponent(shareKey)}` };
	}

	// Movy: found by its own page, out of sight (sources/movy.ts); played through the relay.
	if (parseMovyShareKey(shareKey)) {
		const playlist = await movyStream(shareKey, refresh);
		if (!playlist) return { url: '', debug: await nothingFrom('Movy', 'Movy has nothing for this right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}&copy=${encodeURIComponent(movyCopyName(shareKey))}` };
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
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}` };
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
		if (!playlist) return { url: '', debug: await nothingFrom('HydraHD', 'HydraHD has nothing for this right now') };
		return { url: `/api/watch/relay?u=${encodeURIComponent(playlist)}` };
	}

	// Xumo Play (sources/xumo.ts): its own plain playlist, through the relay.
	if (parseXumoShareKey(shareKey)) {
		const found = await xumoStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Xumo Play', found.why) };
		return { url: found.url };
	}

	// Tubi (sources/tubi.ts): plain HLS only (DRM titles skipped — BuyDRM rejects Electron's CDM).
	if (parseTubiShareKey(shareKey)) {
		const found = await tubiStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('Tubi', found.why) };
		return { url: found.url };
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
		const found = await channelStream(shareKey);
		if (!found.url) return { url: '', debug: found.why };
		return { url: found.url };
	}

	// AllAnime (sources/allanime.ts): asked directly, after its check is ticked on the computer; played through the relay.
	if (parseAllanimeShareKey(shareKey)) {
		const found = await allanimeStream(shareKey, refresh);
		if (!found.url) return { url: '', debug: await nothingFrom('AllAnime', found.why) };
		const direct = !/\.m3u8(\?|$|#)|master\.m3u8|playlist\.m3u8/i.test(found.url);
		return { url: `/api/watch/relay?u=${encodeURIComponent(found.url)}${direct ? '&direct=1' : ''}` };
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
	if (ahead && fid > 0 && url.startsWith('https:') && url.includes('.m3u8') && (await showboxAheadAllowed())) {
		trustVideoHost(url, 'febbox');
		return { url: `/api/watch/relay?u=${encodeURIComponent(url)}&copy=${encodeURIComponent(`showbox:${fid}`)}`, debug: result.debug };
	}
	return { url, debug: result.debug };
}
