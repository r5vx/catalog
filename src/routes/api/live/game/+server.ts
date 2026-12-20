import { json } from '@sveltejs/kit';
import { liveGame } from '$lib/server/sources/daddylive';
import { cdnSchedule } from '$lib/server/sources/cdnlivetv';
import { tvAppSchedule } from '$lib/server/sources/thetvapp';
import { streamFreeSchedule } from '$lib/server/sources/streamfree';
import { onDemandSchedule } from '$lib/server/sources/ondemand';
import type { RequestHandler } from './$types';

/** One game on the schedule (?id=), for the player's list of its other channels. */
export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id') ?? '';
	const schedules = await Promise.all([
		cdnSchedule().catch(() => []),
		tvAppSchedule().catch(() => []),
		streamFreeSchedule().catch(() => []),
		onDemandSchedule().catch(() => [])
	]);
	const game = schedules.flat().find((one) => one.id === id) ?? await liveGame(id).catch(() => null);
	return json({ game });
};
