import { error, json } from '@sveltejs/kit';
import { liveSavedList, saveLive, unsaveLive } from '$lib/server/db/queries';
import { liveGame } from '$lib/server/liveGames';
import type { LiveGame } from '$lib/live';
import type { RequestHandler } from './$types';

/** What this profile has saved: the channels' numbers and the games' ids (for the player's star). */
export const GET: RequestHandler = async () => {
	const saved = liveSavedList();
	return json({
		channels: saved.filter((r) => r.kind === 'channel').map((r) => Number(r.key)),
		games: saved.filter((r) => r.kind === 'game').map((r) => r.key)
	});
};

/**
 * Saves a channel or a game to Live TV's Saved, or takes it off: { kind: 'channel', id, name } or
 * { kind: 'game', id } (`game` as well from a page, in case it has just left the schedule), with
 * saved: true or false.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const saved = body?.saved !== false;
	if (body?.kind === 'channel' && Number.isInteger(body.id)) {
		if (saved) saveLive('channel', String(body.id), String(body.name ?? `Channel ${body.id}`));
		else unsaveLive('channel', String(body.id));
		return json({ ok: true });
	}
	const id: unknown = body?.id ?? body?.game?.id;
	if (body?.kind !== 'game' || typeof id !== 'string') error(400, 'Which channel or game?');
	const listed = await liveGame(id);
	const given = body.game && typeof body.game.title === 'string' && Number(body.game.start) > 0 && Array.isArray(body.game.channels) ? (body.game as LiveGame) : null;
	if (saved) {
		const game = listed ?? given;
		if (!game) error(404, "That game isn't on the schedule.");
		// (Its score and what's picked from its channels are only right now.)
		saveLive('game', game.id, String(game.title), JSON.stringify({ ...game, score: undefined, best: undefined, local: undefined }));
	} else {
		// It may have been saved under another site's id, or before its time was changed.
		for (const one of new Set([id, listed?.id, ...(listed?.also ?? []), ...(given?.also ?? [])])) if (typeof one === 'string') unsaveLive('game', one);
	}
	return json({ ok: true });
};
