/**
 * Whether two sites' listings are the same game. Each site writes it its own way ("RSB Berkane vs
 * Widad Témara", "RS Berkane vs Widad Temara"), and about one game in ten was on Live TV twice.
 */
import { isOnNow, type LiveGame } from '$lib/live';
import { plainTeam, sidesOf } from './teamNames';

const MINUTE = 60_000;

/** A game with its names taken apart, so each is only worked out once. */
export type Compared = { game: LiveGame; kind: string; sides: [string[], string[]] | null; words: string[] };

/** What a site adds to tell a club's other teams apart. */
const WOMEN = /\b(w|women|womens|ladies|girls|femenil|femenina|feminina|feminine|femminile|frauen|wnba|nwsl|wsl|pwhl|ncaaw|lovb)\b/;
const YOUTH = /\bu ?(\d\d)\b/;
const RESERVES = /\b(ii|b|reserves?)$/;
/** Said about an event, not its name. */
const GENERAL = new Set('vs v live day night round session stage match final finals show of at and'.split(' '));

/** "" for the first team, else "women", "u20", "reserves": those never count as the first team's game. */
function kindOf(game: LiveGame, sides: string[]): string {
	const all = plainTeam(`${game.league} ${game.title}`);
	return [
		WOMEN.test(all) ? 'women' : '',
		YOUTH.exec(all)?.[1] ?? '',
		sides.some((side) => RESERVES.test(side)) ? 'reserves' : ''
	].join('|');
}

/** A side's words, without what kindOf() says and lone letters ("Sinner J."). */
function wordsOf(side: string): string[] {
	const all = side.split(' ').filter(Boolean);
	const words = all.filter((word) => word.length > 1 && !WOMEN.test(word) && !/^u\d\d$/.test(word));
	return words.length ? words : all;
}

export function compared(game: LiveGame): Compared {
	const sides = sidesOf(game.title)?.map(plainTeam);
	return {
		game,
		kind: kindOf(game, sides ?? []),
		sides: sides ? [wordsOf(sides[0]), wordsOf(sides[1])] : null,
		words: plainTeam(game.title.replace(/#\d+/g, '')).split(' ')
	};
}

const holds = (long: string[], short: string[]) => short.every((word) => long.includes(word));
/** One name is the other with less in it: "Lions" and "Detroit Lions". */
const sameSide = (a: string[], b: string[]) => (a.length < b.length ? holds(b, a) : holds(a, b));

/** Whether `short` is `words` shortened, each to its first letter or left whole: "utsa" for "ut san antonio". */
const shortFor = (short: string, words: string[]): boolean =>
	!short || (words.length > 0 && ((short.startsWith(words[0]) && shortFor(short.slice(words[0].length), words.slice(1))) || (short[0] === words[0][0] && shortFor(short.slice(1), words.slice(1)))));

/** Whether one of `a`'s words is `b` shortened: "UTSA Roadrunners" and "UT San Antonio". */
const shortened = (a: string[], b: string[]) => b.length > 1 && a.some((word) => word.length > 2 && word.length < 6 && shortFor(word, b));

/** Alike enough when the other side is the same: a word in common ("Gouna" and "Gounah" count), or one is short for the other. */
const alike = (a: string[], b: string[]) =>
	a.some((word) => word.length > 2 && b.some((other) => other === word || (Math.min(word.length, other.length) > 3 && (other.startsWith(word) || word.startsWith(other))))) ||
	shortened(a, b) ||
	shortened(b, a);

const unknown = (side: string[]) => /^(tba|tbd|tbc|winner|loser)$/.test(side[0]);

/**
 * How many minutes apart the two listings of one game start, or null when they're two games. A site
 * can be an hour off, so with both teams the same up to an hour and a half is still one game; with one
 * team only alike, half an hour (a team plays once at a time).
 */
export function sameGame(a: Compared, b: Compared, now = Date.now()): number | null {
	if (a.kind !== b.kind) return null;
	if (a.game.sport !== b.game.sport && a.game.sport !== 'other' && b.game.sport !== 'other') return null;
	// A site that only says "live" doesn't know when it started: the other's has to be on now.
	const guessed = a.game.guessed || b.game.guessed;
	if (guessed && !(isOnNow(a.game, now) && isOnNow(b.game, now))) return null;
	const apart = guessed ? 0 : Math.abs(a.game.start - b.game.start) / MINUTE;
	if (apart > 90) return null;
	if (a.sides && b.sides) {
		const [one, two] = a.sides;
		for (const [first, second] of [b.sides, [b.sides[1], b.sides[0]]]) {
			if (unknown(one) || unknown(two) || unknown(first) || unknown(second)) continue;
			const sames = Number(sameSide(one, first)) + Number(sameSide(two, second));
			if (sames === 2) return apart;
			if (sames === 1 && apart <= 30 && a.game.sport === b.game.sport && (sameSide(one, first) ? alike(two, second) : alike(one, first))) return apart;
		}
		return null;
	}
	if (apart > 20 || a.game.sport !== b.game.sport) return null;
	// An event, not two sides: "NFL RedZone" and "RedZone", "AEW Wednesday Night Dynamite" and "All Elite Wrestling (AEW): Dynamite".
	const both = a.words.filter((word) => b.words.includes(word) && !GENERAL.has(word) && !/^\d+$/.test(word));
	return both.length && (sameSide(a.words, b.words) || (a.game.sport === 'fighting' && !a.sides && !b.sides && both.length > 1)) ? apart : null;
}
