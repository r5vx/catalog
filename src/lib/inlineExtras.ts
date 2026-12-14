/*
 * An anime's films and OVAs among its episodes, where they came out (the episode lists on a title's page
 * and in the player). Everything else it has is in its Specials tab.
 */

/** The day a film goes by: its own, or the middle of its year. */
export function inlineFilmDate(film: { date?: string; year: number | null }): string | null {
	return film.date || (film.year ? `${film.year}-07-01` : null);
}

/** About the show rather than part of it, or the same story over again. */
const ABOUT = /\b(?:after ?show|recap|digest|omnibus|compilation|summary|preview|trailer|teaser|promo|making of|behind the scenes|interview|commentary|panel|bloopers|outtakes|deleted scenes|featurette|chibi theater|live event|reading)\b/i;

/**
 * Whether a special goes between the episodes: an anime's OVAs do. Other shows' never do, since what
 * TMDB lists as their specials is nearly all about the show: The Expanse's aftershows sat between the
 * episodes of its season 6 (a friend's report, 2026-12-13). Nor do shorts of a few minutes.
 */
export const goesBetweenEpisodes = (special: { name?: string; runtime?: number | null }, anime: boolean): boolean =>
	anime && !ABOUT.test(special.name ?? '') && !(special.runtime && special.runtime < 10);
