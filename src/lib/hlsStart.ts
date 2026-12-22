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
