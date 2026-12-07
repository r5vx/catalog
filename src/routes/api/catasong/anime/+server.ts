import { error, json } from '@sveltejs/kit';
import { choicesFor, dailyRound, flagFor, guess, guessDaily, guessNames, isDailyRound, isKinds, isLevel, newRound, noteStreak, postersFor, warm } from '$lib/server/catasong/anime';
import { isMode } from '$lib/server/gameScores';

const fresh = { headers: { 'Cache-Control': 'no-store' } };

/**
 * ?do=round&level=easy&kinds=both → a new round's token; ?do=names → the guess box's list;
 * ?do=warm&level= → start making that level's list; ?do=posters&level= → background posters.
 */
export function GET({ url }) {
	const what = url.searchParams.get('do');
	if (what === 'daily') return json(dailyRound(url.searchParams.get('mode') === 'typed' ? 'typed' : 'choice'), fresh);
	if (what === 'names') {
		const names = guessNames();
		if (!names.length) error(503, 'The anime search index is not ready.');
		return json(names, fresh);
	}
	const level = url.searchParams.get('level');
	if (what === 'warm' || what === 'posters') {
		if (!isLevel(level)) error(400, 'Unknown level.');
		if (what === 'warm') {
			const kinds = url.searchParams.get('kinds') ?? 'both';
			warm(level, isKinds(kinds) ? kinds : 'both');
			return json({ ok: true }, fresh);
		}
		return json(postersFor(level), fresh);
	}
	if (what === 'round') {
		const kinds = url.searchParams.get('kinds') ?? 'both';
		if (!isLevel(level) || !isKinds(kinds)) error(400, 'Unknown level.');
		const streak = Math.min(10_000, Math.max(0, Number(url.searchParams.get('streak')) || 0));
		const round = newRound(level, kinds, streak);
		return json('token' in round ? { ...round, choices: choicesFor(round.token) ?? [] } : round, fresh);
	}
	if (what === 'flag') {
		const token = url.searchParams.get('token');
		const streak = url.searchParams.get('streak');
		if (!token || !streak) error(400, 'Missing token.');
		return json(flagFor(token, streak), fresh);
	}
	if (what === 'choices') {
		const token = url.searchParams.get('token');
		if (!token) error(400, 'Missing token.');
		const choices = choicesFor(token);
		if (!choices) error(404, 'Round not found.');
		return json(choices, fresh);
	}
	error(400, 'Unknown ask.');
}

/** { token, id } guesses (id null gives up); { level, mode, streak } notes a streak (mode: choice or typed). */
export async function POST({ request }) {
	const body = (await request.json().catch(() => ({}))) as { token?: unknown; id?: unknown; level?: unknown; streak?: unknown; mode?: unknown };
	if (typeof body.token === 'string') {
		const id = typeof body.id === 'number' ? body.id : null;
		if (isDailyRound(body.token)) {
			if (!isMode(body.mode)) error(400, 'Unknown answer mode.');
			const play = await guessDaily(body.token, id, body.mode);
			if (!play) error(409, 'That guess is not available.');
			return json(play, fresh);
		}
		const answer = await guess(body.token, id);
		if (!answer) error(404, 'That round is over.');
		return json(answer);
	}
	if (isLevel(body.level) && isMode(body.mode) && typeof body.streak === 'number') return json(noteStreak(body.level, body.mode, Math.floor(body.streak)));
	error(400, 'Unknown ask.');
}
