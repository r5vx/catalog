import { json } from '@sveltejs/kit';
import { liveGame } from '$lib/server/sources/daddylive';
import { cdnSchedule } from '$lib/server/sources/cdnlivetv';
import { tvAppSchedule } from '$lib/server/sources/thetvapp';
import { streamFreeSchedule } from '$lib/server/sources/streamfree';
import { onDemandSchedule } from '$lib/server/sources/ondemand';
import type { RequestHandler } from './$types';

/** Each source's game ids have their own prefix: only ask the schedule that can hold this id. */
const scheduleFor = (id: string) => {
	if (id.startsWith('sf-')) return streamFreeSchedule();
	if (id.startsWith('od-')) return onDemandSchedule();
	if (id.startsWith('tvapp-')) return tvAppSchedule();
	if (id.startsWith('cdn-')) return cdnSchedule();
	return null;
};
/** DaddyLive ids are 12-char hashes; if it isn't there, check the other schedules only briefly. */
const within = <T>(work: Promise<T>, ms: number, fallback: T) =>
	Promise.race([work, new Promise<T>((done) => setTimeout(() => done(fallback), ms).unref?.())]);

/** One game on the schedule (?id=), for the player's list of its other channels. */
export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id') ?? '';
	if (!id) return json({ game: null });
	const own = scheduleFor(id);
	if (own) {
		const game = (await own.catch(() => [])).find((one) => one.id === id) ?? null;
		return json({ game });
	}
	// DaddyLive (or an unknown id): its own lookup is the one that knows it, without waiting on
	// three other schedules first. The guide already has the merged channels shown on Live TV.
	let game = await within(liveGame(id).catch(() => null), 5000, null);
	if (!game) {
		const lists = await within(
			Promise.all([cdnSchedule(), tvAppSchedule(), streamFreeSchedule(), onDemandSchedule()].map((p) => p.catch(() => []))),
			1500,
			[] as Awaited<ReturnType<typeof cdnSchedule>>[]
		);
		game = lists.flat().find((one) => one.id === id) ?? null;
	}
	return json({ game });
};
