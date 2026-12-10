/**
 * The extra numbers under a profile's tiles: titles watched in each of the last 12 months, the
 * genre watched most, the favorite decade and the average rating. Made from the library on each
 * computer (server/profileStats.ts) and sent to the meeting point with Watched lately, so friends
 * see them too.
 */
export type ProfileStats = {
	/** Titles watched per month, oldest first; the last one is `end`. */
	months: number[];
	/** The newest month, "2026-12". */
	end: string;
	genre: string;
	/** "2010s", or '' when there isn't one. */
	decade: string;
	/** Average rating out of 10, or null when nothing is rated. */
	avg: number | null;
};

/** The stats as they came from somewhere else (the meeting point), or null when they make no sense. */
export function readProfileStats(value: unknown): ProfileStats | null {
	if (!value || typeof value !== 'object') return null;
	const v = value as Record<string, unknown>;
	const months = Array.isArray(v.months) ? v.months.slice(-12).map((n) => Math.max(0, Math.min(9999, Math.round(Number(n) || 0)))) : [];
	if (months.length !== 12) return null;
	const end = typeof v.end === 'string' && /^\d{4}-\d{2}$/.test(v.end) ? v.end : '';
	if (!end) return null;
	const avg = v.avg === null || v.avg === undefined || !Number.isFinite(Number(v.avg)) ? null : Math.max(0, Math.min(10, Number(v.avg)));
	return {
		months,
		end,
		genre: typeof v.genre === 'string' ? v.genre.slice(0, 30) : '',
		decade: typeof v.decade === 'string' && /^\d{4}s$/.test(v.decade) ? v.decade : '',
		avg
	};
}

/** Short month names for the 12 bars, oldest first ("Jan" … "Dec"), ending at `end`. */
export function monthNames(end: string): string[] {
	const [year, month] = end.split('-').map(Number);
	return Array.from({ length: 12 }, (_, i) => {
		const d = new Date(Date.UTC(year, month - 1 - (11 - i), 1));
		return d.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
	});
}
