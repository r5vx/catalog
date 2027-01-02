/**
 * Each Browse tab's own filter vocabulary. Movies and TV use TMDB's own genre numbers,
 * Anime uses AniList's genres and descriptive tags (Isekai, Time Skip, ...), and Manga &
 * Webtoons uses its AniList/MangaDex genre and tag names (src/lib/manga.ts).
 */
export type BrowseOption = { value: string; label: string };

export const MOVIE_GENRES: BrowseOption[] = [
	{ value: '28', label: 'Action' },
	{ value: '12', label: 'Adventure' },
	{ value: '16', label: 'Animation' },
	{ value: '35', label: 'Comedy' },
	{ value: '80', label: 'Crime' },
	{ value: '99', label: 'Documentary' },
	{ value: '18', label: 'Drama' },
	{ value: '10751', label: 'Family' },
	{ value: '14', label: 'Fantasy' },
	{ value: '36', label: 'History' },
	{ value: '27', label: 'Horror' },
	{ value: '9648', label: 'Mystery' },
	{ value: '10749', label: 'Romance' },
	{ value: '878', label: 'Sci-Fi' },
	{ value: '53', label: 'Thriller' },
	{ value: '10752', label: 'War' },
	{ value: '37', label: 'Western' }
];

/** TMDB's television genres (different numbers from films, e.g. 10759 Action & Adventure). */
export const TV_GENRES: BrowseOption[] = [
	{ value: '10759', label: 'Action & Adventure' },
	{ value: '16', label: 'Animation' },
	{ value: '35', label: 'Comedy' },
	{ value: '80', label: 'Crime' },
	{ value: '99', label: 'Documentary' },
	{ value: '18', label: 'Drama' },
	{ value: '10751', label: 'Family' },
	{ value: '10762', label: 'Kids' },
	{ value: '9648', label: 'Mystery' },
	{ value: '10763', label: 'News' },
	{ value: '10764', label: 'Reality' },
	{ value: '10765', label: 'Sci-Fi & Fantasy' },
	{ value: '10766', label: 'Soap' },
	{ value: '10767', label: 'Talk' },
	{ value: '10768', label: 'War & Politics' },
	{ value: '37', label: 'Western' }
];

/** AniList's anime genres (the adult-only ones are shown only with 18+ allowed). */
export const ANIME_GENRES: BrowseOption[] = [
	{ value: 'Action', label: 'Action' },
	{ value: 'Adventure', label: 'Adventure' },
	{ value: 'Comedy', label: 'Comedy' },
	{ value: 'Drama', label: 'Drama' },
	{ value: 'Fantasy', label: 'Fantasy' },
	{ value: 'Horror', label: 'Horror' },
	{ value: 'Mahou Shoujo', label: 'Mahou Shoujo' },
	{ value: 'Mecha', label: 'Mecha' },
	{ value: 'Music', label: 'Music' },
	{ value: 'Mystery', label: 'Mystery' },
	{ value: 'Psychological', label: 'Psychological' },
	{ value: 'Romance', label: 'Romance' },
	{ value: 'Sci-Fi', label: 'Sci-Fi' },
	{ value: 'Slice of Life', label: 'Slice of Life' },
	{ value: 'Sports', label: 'Sports' },
	{ value: 'Supernatural', label: 'Supernatural' },
	{ value: 'Thriller', label: 'Thriller' }
];

/** Descriptive AniList tags people actually filter by; all are shown in Browse (with search). */
export const ANIME_TAGS: BrowseOption[] = [
	'Isekai', 'Reverse Isekai', 'Time Skip', 'Reincarnation', 'Villainess', 'Female Protagonist', 'Male Protagonist',
	'School', 'Magic', 'Martial Arts', 'Super Power', 'Demons', 'Vampire', 'Military', 'Historical', 'Police',
	'Survival', 'Revenge', 'Tragedy', 'Anti-Hero', 'Love Triangle', 'Found Family', 'Coming of Age', 'Time Loop',
	'Iyashikei', 'Shounen', 'Seinen', 'Shoujo', 'Josei', 'Kids', 'Space', 'Cyborg', 'Dungeon', 'Cultivation',
	'Swordplay', 'Assassins', 'Ninja', 'Samurai', 'Pirates', 'Post-Apocalyptic', 'Dystopian', 'Cyberpunk',
	'Steampunk', 'Virtual World', 'Video Games', 'Gambling', 'Food', 'Gore', 'Parody', 'Office', 'Boxing',
	'Basketball', 'Football', 'Volleyball', 'Baseball', 'Lovecraftian', 'Monsters', 'Ghost', 'Zombie'
].map((name) => ({ value: name, label: name }));

/** Whether a selected chip value belongs to the tab's own vocabulary. */
export function optionValues(tab: string): BrowseOption[] {
	if (tab === 'anime') return ANIME_GENRES;
	if (tab === 'tv') return TV_GENRES;
	return MOVIE_GENRES;
}
