const said = (line: string, name: string) => new RegExp(`[:,]${name}=(?:"([^"]*)"|([^,]*))`).exec(line)?.slice(1).find((v) => v !== undefined) ?? '';

/** The sound being listened to, for the next episode's to be the same: its language and its name, as the playlist says them. */
export type SoundWanted = { lang?: string; name?: string };

/**
 * The quality and the sound the player will start a list of qualities with (WatchPlayer's
 * onManifest): the best H.264 picture with sound the browser plays (Dolby's it doesn't), at most
 * `height` tall, and the sound track heard now, else the playlist's own pick.
 */
export function whatWillPlay(list: string, sound: SoundWanted = {}, height = Infinity): { picture: string; sound: string } | null {
	const lines = list.split('\n').map((l) => l.trim());
	const pictures = lines.flatMap((line, i) => {
		if (!line.startsWith('#EXT-X-STREAM-INF')) return [];
		const address = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
		if (!address) return [];
		const codecs = said(line, 'CODECS');
		const [wide, tall] = said(line, 'RESOLUTION').split('x').map(Number);
		return [{
			address,
			bandwidth: Number(said(line, 'BANDWIDTH')) || 0,
			h264: !codecs || /avc[13]/.test(codecs),
			heard: !/ec-3|ac-3|dts/i.test(codecs),
			// (A wide film is 1920 × 800: by its width.)
			fits: !tall || Math.min(tall, (wide * 9) / 16) <= height * 1.1,
			group: said(line, 'AUDIO')
		}];
	});
	let usable = pictures;
	for (const rule of ['heard', 'h264', 'fits'] as const) if (usable.some((p) => p[rule])) usable = usable.filter((p) => p[rule]);
	const picture = usable.sort((a, b) => b.bandwidth - a.bandwidth)[0];
	if (!picture) return null;
	const sounds = lines
		.filter((l) => l.startsWith('#EXT-X-MEDIA') && said(l, 'TYPE') === 'AUDIO' && said(l, 'URI') && (!picture.group || said(l, 'GROUP-ID') === picture.group))
		.map((l) => ({ address: said(l, 'URI'), lang: said(l, 'LANGUAGE').toLowerCase(), name: said(l, 'NAME'), usual: said(l, 'DEFAULT') === 'YES' }));
	const lang = (sound.lang ?? '').toLowerCase();
	const heard =
		(lang && sounds.find((s) => s.lang === lang && s.name === sound.name)) ||
		(lang && sounds.find((s) => s.lang === lang)) ||
		sounds.find((s) => s.usual) ||
		sounds[0];
	return { picture: picture.address, sound: heard ? heard.address : '' };
}
