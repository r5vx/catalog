/**
 * Catalog Wrapped: the year looked back on, for whoever is watching (routes/wrapped). Home offers it
 * from December 1 to January 15 (WrappedCard.svelte); your own profile keeps every year's. All of it
 * comes from the library on this computer (server/wrapped.ts).
 */
import { month as longMonth, shortMonth, weekday } from './dates';

export type WrappedTitle = {
	/** "tmdb:tv:65942", "anilist:21355", or its name when nothing else is known. */
	key: string;
	title: string;
	year: number | null;
	kind: 'movie' | 'tv' | 'anime';
	poster: string | null;
	/** Kept from friends (its menu's "Hide from friends"): left off the picture to save. */
	hidden?: boolean;
};

export type Wrapped = {
	year: number;
	/** Whose: the profile's name. */
	name: string;
	/** The first and last day anything was watched ("2026-09-20"). */
	from: string;
	to: string;
	/** `sports`: replays of games. */
	minutes: { all: number; movie: number; tv: number; anime: number; sports: number };
	counts: { movies: number; shows: number; episodes: number };
	/** Posters of everything watched, the latest first. */
	posters: string[];
	moviePosters: string[];
	showPosters: string[];
	/** Shows by the time spent on them. */
	mostWatched: (WrappedTitle & { minutes: number; episodes: number })[];
	/** The year's titles by your rating (out of 10), and what they average. */
	rated: (WrappedTitle & { rating: number })[];
	average: number | null;
	genres: { name: string; count: number }[];
	/** Actors in the most of the year's titles. */
	people: { name: string; photo: string | null; titles: WrappedTitle[] }[];
	/** From the first month with anything in it: "2026-09" and what was watched in it, in order. */
	months: { month: string; titles: WrappedTitle[]; minutes: number }[];
	biggest: { day: string; minutes: number; titles: (WrappedTitle & { episodes: number })[] } | null;
	/** The most days in a row with something watched. */
	run: { days: number; from: string; to: string } | null;
	/** Minutes watched in each hour of the day, and on each day of the week (Sunday first). */
	hours: number[];
	weekdays: number[];
	marks: (WrappedTitle & { mark: 'First watched' | 'Latest watched' | 'Oldest title' | 'Longest movie' | 'Newest title'; note: string })[];
	manga: { chapters: number; series: { title: string; cover: string | null; chapters: number }[] } | null;
	/** One show watched episode after episode in a single day (3+ episodes), when there was one. */
	binge: { title: WrappedTitle; episodes: number; day: string } | null;
	/** The longest unbroken stretch of watching in the year (back-to-back hours), when it was 90 minutes or more. */
	session: { title: WrappedTitle; minutes: number; from: string; to: string; episodes: number } | null;
	/** A title they came back to again and again: rewatched, or watched on several different days. */
	comfort: { title: WrappedTitle; note: string } | null;
	/** A title that waited in the library the longest before finally being watched this year. */
	wait: { title: WrappedTitle; since: string; days: number } | null;
	/** Three quick words about how they watch and what they watch. */
	persona: {
		time: { label: string; note: string };
		habit: { label: string; note: string };
		taste: { label: string; note: string };
	};
};

/** Wide pictures and title logos, by a title's key. */
export type WrappedArt = Record<string, { backdrop: string | null; logo: string | null }>;

/** What Home's card shows. */
export type WrappedOffer = { year: number; posters: string[] };

/** The first year with enough history to look back on. */
export const FIRST_WRAPPED_YEAR = 2027;

/** The year Home offers now: this one from December 1, the last one until January 15. */
export function wrappedSeason(now = new Date()): number | null {
	const year = now.getMonth() === 11 ? now.getFullYear()
		: now.getMonth() === 0 && now.getDate() <= 15 ? now.getFullYear() - 1
		: null;
	return year != null && year >= FIRST_WRAPPED_YEAR ? year : null;
}

/** The same posters with neighbors apart: four films of one series, watched in a row, don't sit side by side. */
export function spread<T>(list: T[]): T[] {
	const n = list.length;
	if (n < 5) return list;
	const shared = (a: number, b: number): number => (b ? shared(b, a % b) : a);
	let step = Math.round(n * 0.38);
	while (shared(step, n) !== 1) step++;
	return list.map((_, i) => list[(i * step) % n]);
}

/** "Oct 28", "October 28", "Wednesday", "October": translate.ts writes these the language's own way. */
export const monthName = (month: string, style: 'short' | 'long' = 'short') => (style === 'long' ? longMonth : shortMonth)(`${month}-01`);
/** Sunday is 0. (2026-11-29 was one.) */
export const weekdayAt = (index: number) => weekday(`2026-${index === 0 ? '11-29' : index === 1 ? '11-30' : `12-0${index - 1}`}`);
/** "11 PM". */
export const hourName = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;
