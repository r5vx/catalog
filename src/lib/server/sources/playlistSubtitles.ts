/**
 * The subtitles ARTE's and NFB's own playlists list. Catalog's player draws its own subtitles and
 * turns a playlist's off, so they're offered in its Subtitles menu instead, first in the list: they
 * were made for that very video, and most of ARTE's films are in French or German with English
 * subtitles that are only there.
 *
 * One is known by its copy and its name there ("arte:111699-005-A#English"), since the addresses
 * change with every fresh link; /api/watch/subtitle-content asks for its text by that.
 */
import { languageByCode } from '$lib/i18n/languages';
import { arteStream, parseArteShareKey } from './arte';
import { nfbStream, parseNfbShareKey } from './nfb';

const ASK = { headers: { 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' } };

const sourceOf = (shareKey: string) => (parseArteShareKey(shareKey) ? 'ARTE' : parseNfbShareKey(shareKey) ? 'NFB' : null);

/** Whether a copy's subtitles are in its playlist. */
export const hasPlaylistSubtitles = (shareKey: string) => sourceOf(shareKey) !== null;

async function read(url: string): Promise<{ text: string; url: string }> {
	const response = await fetch(url, { ...ASK, signal: AbortSignal.timeout(10_000) });
	if (!response.ok) throw new Error(`answered ${response.status}`);
	return { text: await response.text(), url: response.url || url };
}

/** The sound and subtitle tracks a copy's main playlist lists. */
async function tracksOf(shareKey: string) {
	const playlist = await (parseArteShareKey(shareKey) ? arteStream(shareKey) : nfbStream(shareKey));
	if (!playlist) return [];
	const main = await read(playlist);
	return main.text.split('\n').filter((line) => line.startsWith('#EXT-X-MEDIA:')).map((line) => {
		const value = (name: string) => new RegExp(`[:,]${name}=(?:"([^"]*)"|([^",\\s]*))`).exec(line)?.slice(1).find(Boolean) ?? '';
		const uri = value('URI');
		return {
			type: value('TYPE'),
			lang: value('LANGUAGE').slice(0, 2).toLowerCase(),
			name: value('NAME'),
			url: uri ? new URL(uri, main.url).href : '',
			forced: value('FORCED') === 'YES',
			first: value('DEFAULT') === 'YES'
		};
	});
}

/** A copy's own subtitles, English first (and on by themselves when its sound isn't English). */
export async function playlistSubtitles(shareKey: string): Promise<{ id: string; url: string; lang: string; language: string; fileName: string; source: string; default?: boolean }[]> {
	const source = sourceOf(shareKey);
	if (!source) return [];
	const tracks = await tracksOf(shareKey);
	const sounds = tracks.filter((track) => track.type === 'AUDIO');
	const heard = (sounds.find((track) => track.first) ?? sounds[0])?.lang;
	const english = (track: { lang: string }) => track.lang === 'en';
	return tracks
		.filter((track) => track.type === 'SUBTITLES' && track.url && !track.forced)
		.sort((a, b) => Number(english(b)) - Number(english(a)))
		.map((track, i) => ({
			id: `${shareKey}#${track.name}`,
			url: `${shareKey}#${track.name}`,
			lang: track.lang,
			language: languageByCode(track.lang)?.name ?? track.name.replace(/\s*\(.*$/, ''),
			fileName: track.name,
			source,
			// (NFB's playlists don't say what language they're in: its French films are known by their copy.)
			default: i === 0 && english(track) && Boolean(heard) && heard !== 'en'
		}));
}

/** One of those subtitles' text, its pieces (a few minutes each, timed from the film's start) put together. */
export async function playlistSubtitleText(address: string): Promise<string> {
	const [, shareKey, name] = /^([^#]+)#(.+)$/.exec(address) ?? [];
	const track = shareKey && (await tracksOf(shareKey)).find((one) => one.type === 'SUBTITLES' && one.name === name);
	if (!track || !track.url) return '';
	const list = await read(track.url);
	const pieces = list.text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
	const texts = await Promise.all(pieces.map(async (piece) => (await read(new URL(piece, list.url).href)).text));
	// Each piece starts with its own heading and colors: left out, from the first line of speech on.
	const lines = texts.map((text) => {
		const plain = text.replace(/\r\n?/g, '\n');
		const start = plain.search(/^[\d:.]+[ \t]+-->/m);
		return start < 0 ? '' : plain.slice(start).trim();
	});
	return `WEBVTT\n\n${lines.filter(Boolean).join('\n\n')}\n`;
}
