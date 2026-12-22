/**
 * What an episode list on a title's page says beyond its names, for the computer's and the TV's:
 * which episodes are filler or a recap, and how much is left to watch.
 */
import { askOnce, A_WHILE } from './askOnce';

export type FillerMark = { at: number; kind: 'filler' | 'recap'; aired: string | null };
type Listed = { episode: number; airDate: string | null };

const DAY = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY;

/**
 * Marks onto a season's episodes. MyAnimeList's count and this one can be an episode or two apart
 * (a special one of them numbers), which would put "Filler" on the wrong one: with both days known,
 * the counted episode has to have aired within four days, else it's the one that aired that day, else
 * nothing is marked.
 */
export function placeMarks(marks: FillerMark[], episodes: Listed[]): Map<number, FillerMark['kind']> {
	const placed = new Map<number, FillerMark['kind']>();
	for (const mark of marks) {
		const counted = episodes[mark.at - 1];
		const { aired } = mark;
		if (!aired) {
			if (counted) placed.set(counted.episode, mark.kind);
			continue;
		}
		if (counted && (!counted.airDate || daysApart(counted.airDate, aired) <= 4)) {
			placed.set(counted.episode, mark.kind);
			continue;
		}
		const sameDay = episodes.filter((one) => one.airDate && daysApart(one.airDate, aired) <= 1);
		if (sameDay.length === 1) placed.set(sameDay[0].episode, mark.kind);
	}
	return placed;
}

/** An anime season's filler and recap episodes. `before`: how many episodes the seasons before it have. */
export async function fillerIn(title: string, year: string, before: number, episodes: Listed[]): Promise<Map<number, FillerMark['kind']>> {
	const answer: { marks?: FillerMark[] } | null = await askOnce(
		`/api/tv/filler?${new URLSearchParams({ title, year, before: String(before), count: String(episodes.length) })}`,
		{ keepFor: A_WHILE }
	)
		.then((response) => (response.ok ? response.json() : null))
		.catch(() => null);
	return placeMarks(answer?.marks ?? [], episodes);
}

/* ------------------------------------------------------------ time left */

type Watchable = Listed & { runtime: number | null; progress: number; missing?: boolean };
/** Out from 06:00 UTC the day after its US air date (hasAired on the server). */
const isOut = (one: Listed, now: number) => !one.airDate || now >= Date.parse(`${one.airDate}T00:00:00Z`) + 30 * 60 * 60 * 1000;

/**
 * What's left of a show that's being watched: episodes already out, from the one it's on to the last.
 * `known`: the seasons whose episodes are at hand (the one being watched has to be; the last one, too, as
 * only it can have episodes still to come). Those between are counted whole, at the usual length.
 * Null when it can't be told, or nothing is left.
 */
export function leftOf(
	at: { season: number; episode: number },
	seasons: { number: number; count: number }[],
	known: Map<number, Watchable[]>,
	now = Date.now()
): { episodes: number; minutes: number | null } | null {
	const rest = seasons.filter((one) => one.number > 0 && one.number >= at.season);
	const last = rest.at(-1);
	if (!last || !known.get(at.season)?.length || !known.get(last.number)) return null;

	const lengths = [...known.values()].flat().flatMap((one) => (one.runtime ? [one.runtime] : [])).sort((a, b) => a - b);
	const usual = lengths[Math.floor(lengths.length / 2)] ?? null;
	let episodes = 0;
	let minutes = 0;
	for (const season of rest) {
		const list = known.get(season.number);
		if (!list) {
			episodes += season.count;
			minutes += season.count * (usual ?? 0);
			continue;
		}
		for (const one of list) {
			if (one.missing || !isOut(one, now) || (season.number === at.season && one.episode < at.episode)) continue;
			// (Into its credits: seen.)
			const seen = season.number === at.season && one.episode === at.episode ? one.progress : 0;
			if (seen >= 0.9) continue;
			episodes++;
			minutes += (one.runtime ?? usual ?? 0) * (1 - seen);
		}
	}
	return episodes ? { episodes, minutes: usual ? Math.round(minutes) : null } : null;
}

/** "45 min", "9 h": to the nearest five minutes, and past ten hours to the hour. */
export function roughly(minutes: number): string {
	const near = Math.max(5, Math.round(minutes / 5) * 5);
	if (near < 60) return `${near} min`;
	if (near >= 600) return `${Math.round(minutes / 60)} h`;
	return near % 60 ? `${Math.floor(near / 60)} h ${near % 60} min` : `${near / 60} h`;
}
