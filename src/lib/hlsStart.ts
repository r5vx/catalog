/**
 * The level to start an HLS copy on automatically. A copy called 1080p can carry a 2160p top
 * level (AniPM did, and starting it stalled while the 1080p level was ready). Start at the top
 * level the viewer asked for; if the manifest has nothing at or below it, use its highest level.
 * `4K` means "highest". Callers handle a mini-player handoff's exact height first.
 */
export function cappedStartLevel(levels: { height?: number }[], playable: number[], wanted: string): number {
	const ceiling = wanted === '4K' ? Infinity : parseInt(wanted, 10) || 1080;
	const below = playable.filter((i) => (levels[i]?.height ?? 0) > 0 && (levels[i]?.height ?? 0) <= ceiling);
	return below.length ? below[below.length - 1] : playable.length ? playable[playable.length - 1] : 0;
}

type AudioLevel = {
	height?: number;
	width?: number;
	bitrate?: number;
	audioCodec?: string;
	codecSet?: string;
	videoCodec?: string;
	attrs?: Record<string, unknown>;
	audioGroups?: (string | undefined)[];
};

const audioFacts = (level: AudioLevel): string => {
	const group = level.attrs?.AUDIO;
	return [level.audioCodec, level.codecSet, typeof group === 'string' ? group : '', ...(level.audioGroups ?? []).filter(Boolean)].filter(Boolean).join(' ');
};

/** A Dolby (AC-3 / E-AC-3) sound level: not every Chromium/Electron build can open a decoder for it. */
export function isDolbyAudioLevel(level: AudioLevel): boolean {
	return /(^|[^a-z0-9])(ec-?3|eac-?3|ac-?3|dolby)([^a-z0-9]|$)/i.test(audioFacts(level));
}

/** A level whose picture is HEVC (H.265): only decodable where the device/Electron supports it. */
export function isHevcLevel(level: AudioLevel | undefined): boolean {
	return Boolean(level && /hvc1|hev1|hvc|hevc|h\.?265/i.test(`${level.codecSet ?? ''} ${level.videoCodec ?? ''}`));
}

/**
 * The levels the player may use on this device. With HEVC support (Windows hardware decode)
 * the HEVC 4K levels count too, so a poor H.264 downscale isn't the only choice. Without it,
 * keep the H.264 levels when a copy mixes codecs (never start on an undecodable 4K level).
 */
export function playableLevelIndices(levels: AudioLevel[], canHevc: boolean): number[] {
	const all = levels.map((_, index) => index);
	if (levels.length <= 1) return all;
	if (canHevc) return all;
	const h264 = all.filter((i) => /avc[13]/.test(levels[i].codecSet || levels[i].videoCodec || ''));
	return h264.length ? h264 : all;
}

const levelRank = (level: AudioLevel | undefined) => (level?.height ?? 0) * 1_000_000 + (level?.bitrate ?? 0);
const topLevel = (levels: AudioLevel[], indices: number[]): number =>
	indices.reduce((best, i) => (levelRank(levels[i]) > levelRank(levels[best]) ? i : best), indices[0]);

/**
 * The most a 4K HEVC level may take and still be started automatically for a 4K Showbox file used
 * as a 1080p stand-in. Febbox gives about 13 Mbps across parallel connections (2027-01-01); its
 * ~9 Mbps 4K HEVC level fits after Showbox pieces come over up to 20 connections, while heavier
 * 4K levels stay a manual choice.
 */
export const SMOOTH_HEVC_MAX_BITRATE = 10_500_000;

/**
 * Which level an HLS copy starts on.
 *
 * - `4K` preference: the highest playable level, HEVC included (on devices that decode it).
 * - A 4K Showbox file standing in for 1080p (`standIn`): start on its 4K HEVC level when the device
 *   decodes HEVC and that level is within what Febbox can stream smoothly with a clear-audio track
 *   (Doomsday: AAC 4K HEVC ~9 Mbps). Heavier 4K levels stay manual. (Do not gate this on
 *   navigator.connection.downlink: Chromium/Electron reports ~1.55 Mbps even on fast lines, which
 *   kept this PC on the low-quality 1080p H.264 downscale. guardHevcStart and the slow-stop
 *   auto-lower cover a genuinely slow line instead.)
 * - Everything else: the highest playable level at or below the wanted height, as before.
 *
 * The caller follows this with clearAudioLevel() so Dolby-only levels are avoided where AAC exists.
 */
export function chooseStartLevel(
	levels: AudioLevel[],
	playable: number[],
	wanted: string,
	options: { standIn?: boolean; canHevc?: boolean } = {}
): number {
	const usable = playable.filter((i) => levels[i] && (levels[i].height ?? 0) > 0);
	if (!usable.length) return playable.length ? playable[playable.length - 1] : 0;
	if (wanted === '4K') return topLevel(levels, usable);
	const ceiling = parseInt(wanted, 10) || 1080;
	const under = usable.filter((i) => (levels[i].height ?? 0) <= ceiling);
	const normal = under.length ? topLevel(levels, under) : topLevel(levels, usable);
	if (options.standIn && options.canHevc) {
		const ultra = usable.filter((i) => (levels[i].height ?? 0) >= 1500 && isHevcLevel(levels[i]));
		if (ultra.length) {
			const bestUltra = topLevel(levels, ultra);
			const clear = clearAudioLevel(levels, playable, bestUltra);
			const rate = levels[clear].bitrate ?? levels[bestUltra].bitrate ?? 0;
			if (!isDolbyAudioLevel(levels[clear]) && rate > 0 && rate <= SMOOTH_HEVC_MAX_BITRATE) return bestUltra;
		}
	}
	return normal;
}

/** The playable level just below `level` by picture size/bitrate (or -1). Not by index: 4K can be listed first. */
export function levelBelow(levels: AudioLevel[], playable: number[], level: number): number {
	const current = levels[level];
	if (!current) return -1;
	const rank = levelRank(current);
	const lower = playable.filter((i) => i !== level && levelRank(levels[i]) < rank);
	return lower.length ? topLevel(levels, lower) : -1;
}

/** Given a chosen level, the same quality in a non-Dolby sound format when the copy lists one. */
export function clearAudioLevel(levels: AudioLevel[], playable: number[], chosen: number): number {
	const level = levels[chosen];
	if (!level || !isDolbyAudioLevel(level)) return chosen;
	const height = level.height ?? 0;
	const sameHeight = (i: number) => (levels[i]?.height ?? 0) === height;
	const clear = playable.filter((i) => i !== chosen && sameHeight(i) && !isDolbyAudioLevel(levels[i]));
	return clear.length ? clear[clear.length - 1] : chosen;
}

/** Another sound format at the same quality after an audio decoder failure, preferring clear audio. */
export function otherAudioLevel(levels: AudioLevel[], playable: number[], current: number): number {
	const level = levels[current];
	if (!level) return -1;
	const height = level.height ?? 0;
	const same = playable.filter((i) => i !== current && (levels[i]?.height ?? 0) === height);
	const pool = same.length ? same : playable.filter((i) => i !== current);
	if (!pool.length) return -1;
	if (isDolbyAudioLevel(level)) {
		const clear = pool.filter((i) => !isDolbyAudioLevel(levels[i]));
		if (clear.length) return clear[clear.length - 1];
	}
	const keyOf = (l: AudioLevel) => `${l.audioCodec ?? ''}|${String(l.attrs?.AUDIO ?? l.audioGroups?.[0] ?? '')}`.toLowerCase();
	const currentKey = keyOf(level);
	const alternate = pool.filter((i) => !isDolbyAudioLevel(levels[i]) && keyOf(levels[i]) !== currentKey);
	return alternate.length ? alternate[alternate.length - 1] : -1;
}

export type LevelChoice = {
	index: number;
	height: number;
	width: number;
	bitrate: number;
};

/**
 * The resolutions the player's Resolution menu offers: only playable levels (the same H.264
 * ones auto-start uses when a copy lists them), one row per height, picking the clear-audio
 * level (AAC before Dolby E-AC-3) at each. A Showbox 4K file whose ladder is HEVC 4K + H.264
 * 1080p/720p/360p thus offers up to 1080p, never a choppy 4K HEVC switch or duplicate rows
 * (Doomsday).
 */
export function menuLevels(levels: AudioLevel[], playable: number[]): LevelChoice[] {
	const best = new Map<number, number>();
	for (const i of playable) {
		const level = levels[i];
		const height = level?.height ?? 0;
		if (!level || !height) continue;
		const previous = best.get(height);
		if (previous === undefined) {
			best.set(height, i);
			continue;
		}
		const score = (at: number) => (isDolbyAudioLevel(levels[at]) ? 0 : 1_000_000_000) + (levels[at].bitrate ?? 0);
		if (score(i) > score(previous)) best.set(height, i);
	}
	return [...best.entries()]
		.map(([height, index]) => ({
			index,
			height,
			width: levels[index].width ?? 0,
			bitrate: levels[index].bitrate ?? 0
		}))
		.sort((a, b) => b.height - a.height);
}
