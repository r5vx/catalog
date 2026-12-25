/*
 * An anime's films and OVAs among its episodes, where they came out (the episode lists on a title's page
 * and in the player). Everything else it has is in its Specials tab.
 */

/** The day a film goes by: its own, or the middle of its year. */
export function inlineFilmDate(film: { date?: string; year: number | null }): string | null {
	return film.date || (film.year ? `${film.year}-07-01` : null);
}

/**
 * About the show rather than part of it, or the same story over again. The second line came from looking
 * through the specials of 42 big anime (2026-12-14): One Piece's recap shows, guides before a new season,
 * talk shows, a page of storyboards, all tagged OVA between the episodes.
 */
const ABOUT = new RegExp(
	[
		/\b(?:after ?show|recap(?:s|ping|ped)?|digest|omnibus|compilation|summary|preview|trailer|teaser|promo|making of|behind the scenes|interview|commentary|panel|bloopers|outtakes|deleted scenes|featurette|chibi theater|live event|reading)\b/,
		/\b(?:so[su]{1,2}h?yu?u?hen|overview|in-depth guide|(?:serious )?look back|play ?back|storyboards?|art gallery|special feature|support project|comprehensive anatomy|the log of|(?:captain's|proud) log|pre-?(?:broadcast|start)|orchestra|concert|ranking special|picture drama|manner movie|talk \(?\d)/
	]
		.map((part) => part.source)
		.join('|'),
	'i'
);

/**
 * Whether a special goes between the episodes: an anime's OVAs do. Other shows' never do, since what
 * TMDB lists as their specials is nearly all about the show: The Expanse's aftershows sat between the
 * episodes of its season 6 (a friend's report, 2026-12-13). Nor do shorts of a few minutes.
 */
export const goesBetweenEpisodes = (special: { name?: string; runtime?: number | null }, anime: boolean): boolean =>
	anime && !ABOUT.test(special.name ?? '') && !(special.runtime && special.runtime < 10);

const DAY = 86_400_000;
const plain = (name: string) =>
	name
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ'’]/g, '')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/**
 * Whether the player's list is the same as TMDB's seasons, whose names and pictures do for it then: a
 * couple of episodes more or less, but the same specials, or the Specials tab would offer ones no
 * source has.
 */
export function sameSeasons(
	list: { seasons: { number: number; count: number }[]; episodes: { season: number; episode: number }[] },
	seasons: { number: number; count: number }[]
): boolean {
	const specials = list.episodes.filter((e) => e.season === 0);
	return (
		list.seasons.length === seasons.length &&
		list.seasons.every(({ number, count }, i) =>
			number === seasons[i].number && (number ? Math.abs(count - seasons[i].count) <= 2 : count === seasons[i].count && specials.every((e) => e.episode <= count))
		)
	);
}

/** The show's films without those its playable specials make up together (KonoSuba's two-part Bonus Stage). */
export const filmsBeside = <T extends { id: number }>(films: T[], specials: { season: number; film?: number }[]): T[] =>
	films.filter((film) => !specials.some((special) => special.season === 0 && special.film === film.id));

/**
 * Whether a special is one of the show's films. TMDB has many anime films twice, as a film and among the
 * show's specials, and both went between the episodes: Re:ZERO's Memory Snow, Dragon Ball Z's The History
 * of Trunks, One Piece's Adventure of Nebulandia (2026-12-14).
 */
export function isSameFilm(special: { name?: string; airDate?: string | null }, film: { title: string; date?: string }): boolean {
	const name = plain(special.name ?? '');
	const title = plain(film.title);
	if (!name || !special.airDate || !film.date) return false;
	const apart = Math.abs(Date.parse(special.airDate) - Date.parse(film.date)) / DAY;
	// The film is named after the show and then the special: "Re:ZERO … Memory Snow". (On disc or abroad
	// it may have come out months from its own day.)
	if (apart <= 366 && name.length >= 4 && (title === name || title.endsWith(` ${name}`))) return true;
	// Out the same week, in other words: "Episode of Luffy: Adventure on Hand Island". Or the same day,
	// in quite other ones: Gintama's "An Everlasting Flower" is the film "… Eternal Flower".
	const words = name.split(' ').filter((word) => word.length > 3);
	const has = new Set(title.split(' '));
	const shared = words.filter((word) => has.has(word)).length / words.length;
	return words.length >= 2 && ((apart <= 7 && shared >= 0.6) || (apart <= 1 && shared >= 0.5));
}

type AnyFilm = { id: number; title: string; date?: string; year: number | null };
type AnyEpisode = { episode: number; airDate?: string | null; runtime?: number | null };
export type Extra<Film, Episode> = { key: string; date: string; year: string } & (
	| { kind: 'Movie'; film: Film }
	| { kind: 'OVA'; ep: Episode }
);

/**
 * A season's films and OVAs by the number of the episode they come after, from the days they came out.
 * `nextSeason` is the day the next one started; without one they go up to three years after the last episode.
 */
export function extrasAfter<Film extends AnyFilm, Episode extends AnyEpisode>(
	episodes: Episode[],
	films: Film[],
	specials: Episode[],
	{ anime, nextSeason, nameOf }: { anime: boolean; nextSeason?: string | null; nameOf: (ep: Episode) => string | undefined }
): Map<number, Extra<Film, Episode>[]> {
	const after = new Map<number, Extra<Film, Episode>[]>();
	const day = (date: string) => Date.parse(`${date}T00:00:00Z`);
	const aired = episodes.flatMap(({ episode, airDate }) => (airDate ? [{ episode, on: day(airDate) }] : []));
	if (!aired.length) return after;
	const end = nextSeason ? day(nextSeason) : aired[aired.length - 1].on + 3 * 365 * DAY;
	const last = episodes[episodes.length - 1].episode;

	const place = (date: string, extra: { key: string } & ({ kind: 'Movie'; film: Film } | { kind: 'OVA'; ep: Episode })) => {
		const on = day(date);
		if (!(on >= aired[0].on && on < end)) return;
		const before = aired.reduce((latest, one) => (one.on <= on ? one : latest));
		// (TMDB has gaps in long shows' days, Doraemon's: within a season it has to be close to the episode before it.)
		if (before.episode !== last && on - before.on > 120 * DAY) return;
		after.set(before.episode, [...(after.get(before.episode) ?? []), { ...extra, date, year: date.slice(0, 4) }]);
	};
	for (const film of films) {
		const date = inlineFilmDate(film);
		if (date) place(date, { key: `film-${film.id}`, kind: 'Movie', film });
	}
	for (const ep of specials) {
		const { airDate, runtime } = ep;
		const name = nameOf(ep);
		if (!airDate || !goesBetweenEpisodes({ name, runtime }, anime) || films.some((film) => isSameFilm({ name, airDate }, film))) continue;
		// (Already there as an episode: the player has Attack on Titan's Final Chapters as S4E29 and 30.)
		if (name && episodes.some((one) => nameOf(one) === name && one.airDate === airDate)) continue;
		place(airDate, { key: `sp-${ep.episode}`, kind: 'OVA', ep });
	}
	for (const extras of after.values()) extras.sort((a, b) => a.date.localeCompare(b.date));
	return after;
}
