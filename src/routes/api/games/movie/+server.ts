import { error, json } from '@sveltejs/kit';
import { guessRound, guessToday, isLevel, newRound, searchFilms, todayOf, warm, type Guess } from '$lib/server/catasong/movie';

const fresh = { headers: { 'Cache-Control': 'no-store' } };

/**
 * ?do=today → where today's game stands; ?do=round&level=easy → a new Endless round;
 * ?do=warm&level= → find that level's next film; ?do=search&q=… → films for the guess box.
 */
export async function GET({ url }) {
	const what = url.searchParams.get('do');
	if (what === 'search') {
		const films = await searchFilms(url.searchParams.get('q') ?? '');
		if (!films) error(503, 'Movie search is unavailable.');
		return json(films, fresh);
	}
	if (what === 'today') return json((await todayOf()) ?? { empty: true }, fresh);
	const level = url.searchParams.get('level');
	if (!isLevel(level)) error(400, 'Unknown level.');
	if (what === 'warm') {
		warm(level);
		return json({ ok: true }, fresh);
	}
	if (what === 'round') return json((await newRound(level)) ?? { empty: true }, fresh);
	error(400, 'Unknown ask.');
}

function readGuess(raw: unknown): Guess {
	if (raw === null || raw === undefined) return null;
	const g = raw as Record<string, unknown>;
	if (typeof g.id !== 'number' || !Number.isSafeInteger(g.id) || g.id <= 0 || typeof g.title !== 'string') error(400, 'Unknown guess.');
	return { id: g.id, title: g.title, year: typeof g.year === 'number' ? g.year : null };
}

/** { guess } guesses today's film; { token, guess } an Endless round's (guess { id, title, year }, or null to skip). */
export async function POST({ request }) {
	const body = (await request.json().catch(() => ({}))) as { token?: unknown; guess?: unknown };
	const guess = readGuess(body.guess);
	if (typeof body.token === 'string') {
		const round = await guessRound(body.token, guess);
		if (!round) error(404, 'That round is over.');
		return json(round);
	}
	return json((await guessToday(guess)) ?? { empty: true });
}
