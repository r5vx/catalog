import type { AnimeCopies } from './server/sources';

export const FANYME_ORIGIN = 'https://fanyme.net';
export const fanymePage = (release: string, episode: string) => `${FANYME_ORIGIN}/anime/${release}/episode/${episode}`;

export const ANIEMBED_PLAYER = /^https:\/\/aniembed\.se\/e\/([1-9]\d{0,8})\/([1-9]\d{0,5})\?lang=(sub|dub)&autoplay=1$/;
export const FLIXCLOUD_PLAYER = /^https:\/\/flixcloud\.cc\/e\/([a-z0-9]{12})\?v=2&autoPlay=true(?:&a=1)?$/;

/** Use the provider's own FlixCloud link for the selected language. */
export function flixCloudChoice(url: string | undefined, lang: 'sub' | 'dub'): string | undefined {
	if (typeof url !== 'string' || !FLIXCLOUD_PLAYER.test(url)) return undefined;
	return (lang === 'dub') === url.endsWith('&a=1') ? url : undefined;
}

export function fanymeShareKey(release: string, episode: string, player: string, lang: 'sub' | 'dub'): string {
	return `fanyme:episode:${release}:${episode}:${FLIXCLOUD_PLAYER.exec(player)?.[1]}:${lang}`;
}

export function fanymeListing(key?: string) {
	const match = /^fanyme:listed:([a-z0-9-]{1,180}):([a-z0-9-]{1,180})$/.exec(key ?? '');
	return match ? { release: match[1], episode: match[2] } : null;
}

export function fanymePlayer(shareKey: string) {
	const listed = fanymeListing(shareKey);
	if (listed) return { page: fanymePage(listed.release, listed.episode), player: '' };
	const alternate = /^fanyme:aniembed:([a-z0-9-]{1,180}):([a-z0-9-]{1,180}):([1-9]\d{0,8}):([1-9]\d{0,5}):(sub|dub)$/.exec(shareKey);
	if (alternate) {
		const [, release, slug, id, number, lang] = alternate;
		return { page: fanymePage(release, slug), player: `https://aniembed.se/e/${id}/${number}?lang=${lang}&autoplay=1` };
	}
	const found = /^fanyme:episode:([a-z0-9-]{1,180}):([a-z0-9-]{1,180}):([a-z0-9]{12}):(sub|dub)$/.exec(shareKey);
	if (found) {
		const [, release, episode, id, lang] = found;
		return { page: fanymePage(release, episode), player: `https://flixcloud.cc/e/${id}?v=2&autoPlay=true${lang === 'dub' ? '&a=1' : ''}` };
	}
	return fanymeEpisodes.find(e => `fanyme:${e.specialKey}` === shareKey);
}

// Verified Genshiken backup when live discovery cannot load. Existing keys still resolve.
// Keep provider IDs here so a saved episode key survives a player change.
export const fanymeShowId = 34708;
const original = 'genshiken-ova-1813';
const shorts = 'genshiken-nidaime-specials';
const specials = [
	[original, 1, '5js1ejg8hiwl', 'OVA · Episode 1'],
	[original, 2, 'eaw8gfrwwb7p', 'OVA · Episode 2'],
	[original, 3, 'iw4a51z4eh7z', 'OVA · Episode 3'],
	['ramen-tenshi-pretty-menma', 1, 'y32fkw50ustl', 'Ramen Tenshi Pretty Menma'],
	['genshiken-second-generation-ova-19159', 1, '2l0ngzce23nz', 'Second Generation OVA'],
	[shorts, 1, 'dfn5aani4wn6', 'Second Generation Specials · Episode 1'],
	[shorts, 2, '724a3zqu5445', 'Second Generation Specials · Episode 2'],
	[shorts, 3, 'y5fxuy2hjgkm', 'Second Generation Specials · Episode 3'],
	[shorts, 4, 'atiqdf5vj0fm', 'Second Generation Specials · Episode 4']
] as const;

export const fanymeEpisodes = specials.map(([slug, number, id, name], index) => ({
	name,
	tmdbEpisode: index + 1,
	specialKey: `${fanymeShowId}:0:${index + 1}`,
	page: `https://fanyme.net/anime/${slug}/episode/ep-${String(number).padStart(2, '0')}`,
	player: `https://flixcloud.cc/e/${id}?v=2&autoPlay=true`
}));

export function fanymeFiles(showId: number) {
	const copies = new Map<string, AnimeCopies>();
	if (showId !== fanymeShowId) return copies;
	for (const { name, tmdbEpisode, specialKey } of fanymeEpisodes) {
		copies.set(`0-${tmdbEpisode}`, {
			name, tmdbEpisode, specialKey,
			files: [{ fid: -61, source: 'Fanyme', audio: 'Japanese', quality: 'HD', size: '',
				name: 'Fanyme · Japanese audio', shareKey: `fanyme:${specialKey}` }]
		});
	}
	return copies;
}
