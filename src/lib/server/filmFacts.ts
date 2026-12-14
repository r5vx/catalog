/**
 * What a film is told apart by, for the sources looked up by name (NFB, ARTE). Names alone won't do:
 * many short films share one ("Assembly", "The Kiss"), so who directed it, its year and its length
 * have to agree as well.
 *
 * Tried on 900 of NFB's films against TMDB (2026-12-12): 979 pairs had the same name, year and
 * length. Of the 32 with another director, 7 were NFB's own by TMDB's word (a name written another
 * way) and all but one of the other 25 were different films.
 */
import { keepAtMost } from './keepAtMost';
import { tmdbGet } from './metadata/tmdb';
import { normalizeTitle, withoutQualifier } from './metadata/types';

export type FilmDetails = { minutes: number; /** "en", "fr" */ language: string; directors: string[]; companies: string[] };
export type FilmFacts = {
	/** The name asked for, TMDB's English one and the original one. */
	names: string[];
	year: number;
	/** Its length, language, directors and makers: asked of TMDB only once a name has matched. */
	details: () => Promise<FilmDetails | null>;
};

/** A name as it's compared: plain small letters and digits, without "(2013)" or "(TV)" at the end. */
export const nameKey = (title: string) => normalizeTitle(withoutQualifier(title));

type Film = {
	title?: string;
	original_title?: string;
	original_language?: string;
	runtime?: number;
	production_companies?: { name?: string }[];
	credits?: { crew?: { job?: string; name?: string }[] };
};
const films = new Map<number, Promise<Film | null>>();

function filmOf(id: number): Promise<Film | null> {
	let film = films.get(id);
	if (!film) {
		film = tmdbGet<Film>(`/movie/${id}`, { append_to_response: 'credits' });
		films.set(id, film);
		keepAtMost(films, 500);
		// No answer isn't kept: asked again next time.
		void film.then((found) => found ?? films.delete(id));
	}
	return film;
}

/**
 * A film by its TMDB id. `original`: its original name when it's known already (the inventory's list
 * has it), so nothing is asked for the many films no name matches.
 */
export async function filmFacts(id: number, title: string, year: string, original = ''): Promise<FilmFacts> {
	const film = original ? null : await filmOf(id);
	return {
		names: [...new Set([title, film?.title, film?.original_title, original].filter((name): name is string => Boolean(name?.trim())))],
		year: Number(year) || 0,
		details: async () => {
			const found = await filmOf(id);
			return found && {
				minutes: found.runtime ?? 0,
				language: found.original_language ?? '',
				directors: (found.credits?.crew ?? []).filter((c) => /^(?:co-)?director$/i.test(c.job ?? '')).map((c) => c.name ?? ''),
				companies: (found.production_companies ?? []).map((c) => c.name ?? '')
			};
		}
	};
}

/** The words of people's names, to compare ("Norman McLaren", "McLaren, Norman"). */
const namesIn = (people: string[]) => new Set(people.flatMap((name) => normalizeTitle(name).split(' ')).filter((word) => word.length > 2));

/**
 * Whether a source's film, whose name matched, is the TMDB one: 0 for no, higher for surer. `maker`:
 * the source's own name among TMDB's production companies.
 */
export function sameFilm(
	theirs: { name: string; year: number; seconds: number; directors: string[] },
	year: number,
	film: FilmDetails,
	maker?: RegExp
): number {
	const minutes = theirs.seconds / 60;
	const yearsOff = theirs.year && year ? Math.abs(theirs.year - year) : null;
	const lengthOff = film.minutes > 0 && minutes > 0 ? Math.abs(minutes - film.minutes) : null;
	const closeLength = lengthOff !== null && (film.minutes <= 2 ? minutes <= 4 : lengthOff <= Math.max(2, film.minutes * 0.2));

	const [here, there] = [namesIn(theirs.directors), namesIn(film.directors)];
	const bothSay = here.size > 0 && there.size > 0;
	const sameDirector = bothSay && [...here].some((word) => there.has(word));
	if (sameDirector || (maker && film.companies.some((name) => maker.test(name)))) {
		// The right people. Its year can be a festival's, its length another cut's, but not just anything.
		if ((yearsOff ?? 0) > 3) return 0;
		if (lengthOff !== null && !closeLength && (minutes < film.minutes * 0.5 || minutes > film.minutes * 1.6 + 2)) return 0;
		return 10 - (yearsOff ?? 1) - (closeLength ? 0 : 2);
	}
	if (bothSay) return 0;

	// Nobody to go by: the year and length must both agree, exactly so for a name many films have.
	if (yearsOff === null || !closeLength) return 0;
	const ownName = nameKey(theirs.name).split(' ').length >= 3;
	if (ownName ? yearsOff > 1 : yearsOff > 0 || lengthOff! > 1) return 0;
	return 3 - yearsOff;
}
