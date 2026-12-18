/** A dated history label keeps remakes apart even on older clients that only sync a title string. */
export function releaseParts(label: string, year = '') {
	const trimmed = label.trim();
	const match = /^(.*) \(((?:18|19|20)\d{2})\)$/.exec(trimmed);
	return match && (!year || year === match[2]) ? { title: match[1], year: match[2] } : { title: trimmed, year };
}

export type SeriesHit = { id: number; name?: string; original_name?: string; first_air_date?: string };
const plain = (s: string) => s.trim().toLowerCase();
const COMPANION_TITLE_RE = /\b(making\s+of|making\s+|behind\s+the\s+scenes|the\s+story\s+of|inside\s+the\s+making|a\s+look\s+inside|special\s+look|featurette|bonus\s+features?|blooper|gag\s+reel|deleted\s+scenes?|commentary|recap)\b/i;
const notCompanion = (candidate: string | undefined, query: string) =>
	!candidate || COMPANION_TITLE_RE.test(query) || !COMPANION_TITLE_RE.test(candidate);

export const sameName = (hit: SeriesHit, title: string) => [hit.name, hit.original_name].some(n => n && plain(n) === plain(title));
/** A one-word show name isn't enough evidence for a longer title (Alice & Steve). */
export function expandedSeriesName(title: string, candidate: string): boolean {
	const words = (label: string): string[] => releaseParts(label).title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	const query = words(title);
	const found = words(candidate);
	return query.length === 1 && found.length > 1 && found.includes(query[0]);
}

export function seriesHit(hits: SeriesHit[], title: string, year: string) {
	const clean = hits.filter(h => notCompanion(h.name, title) && notCompanion(h.original_name, title));
	const valid = year ? clean.filter(hit => hit.first_air_date?.slice(0, 4) === year) : clean;
	const exact = valid.find(hit => sameName(hit, title));
	if (exact) return exact;
	if (year && clean.some(hit => sameName(hit, title))) return null;
	const first = valid[0];
	return first && !expandedSeriesName(title, first.name ?? '') ? first : null;
}
export function filmHit<T extends { title?: string; original_title?: string; release_date?: string }>(hits: T[], title: string, year: string) {
	const clean = hits.filter(h => notCompanion(h.title, title) && notCompanion(h.original_title, title));
	const same = (h: T) => [h.title, h.original_title].some(n => n && plain(n) === plain(title));
	const valid = year ? clean.filter(h => h.release_date?.slice(0, 4) === year) : clean;
	return valid.find(same) ?? (year && clean.some(same) ? null : valid[0] ?? null);
}
export function progressMatches(label: string, names: string[], year: number | null | undefined, ambiguous: boolean, savedYear = '') {
	const parts = releaseParts(label);
	const release = parts.year || savedYear;
	return names.includes(plain(parts.title)) && (release ? release === String(year) : !ambiguous);
}
export function isRemake(hits: SeriesHit[], title: string) {
	return new Set(hits.filter(hit => sameName(hit, title)).map(hit => hit.first_air_date?.slice(0, 4)).filter(Boolean)).size > 1;
}

/** Only share keys whose numeric field is a TMDB title id, not a provider id. */
export function tmdbIdFromCopy(copy: string, type: string): number {
	const keyed = /^(?:movy|vidfast|vidrift|rive|vixsrc|hydrahd|nyaa|debrid:(?:1080p|2160p)|addon:[a-f0-9]{8}:(?:1080p|2160p)):(tv|movie):(\d+):\d+:\d+(?::(?:avc|hevc|es|fr|de|hi|@[\w.-]+))?$/.exec(copy);
	const archive = type === 'movie' && /^archive:tmdb:(\d+)$/.exec(copy);
	const id = Number(keyed?.[1] === type ? keyed?.[2] : archive ? archive[1] : 0);
	return Number.isSafeInteger(id) && id > 0 ? id : 0;
}
