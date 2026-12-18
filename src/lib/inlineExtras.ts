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
