import { json } from '@sveltejs/kit';
import { askAs } from '$lib/server/askAs';
import { getOrderCache } from '$lib/server/db/queries';
import { withFound, type SkipSegment } from '$lib/skipMerge';
import type { RequestHandler } from './$types';

/**
 * An episode's intro, recap and credits for the Roku, as Catalog's player on a TV has them
 * (src/lib/skipMerge.ts): the databases' and what the computer found by comparing episodes'
 * sound. Not looked for yet: the computer is asked to (as for a Fire TV), for next time.
 * ?title=&year=&season=&episode=&overall=<counted from the show's first>&duration=&fid=&copy=
 */
export const GET: RequestHandler = async ({ url, request }) => {
	const { ask } = askAs({ request, url });
	const get = (name: string) => url.searchParams.get(name) ?? '';
	const copy = get('copy');
	const params = new URLSearchParams({ title: get('title'), year: get('year'), episode: get('overall'), duration: get('duration'), season: get('season'), number: get('episode') });
	const fromDatabases = (await ask<SkipSegment[]>(`/api/watch/skip-times?${params}`, { ms: 30_000 })) ?? [];
	const found = copy ? ((getOrderCache(`skip-found|${copy}`)?.value as SkipSegment[] | undefined) ?? null) : null;
	if (found === null && copy) {
		void ask('/api/watch/skip-found/prepare', {
			body: { title: get('title'), year: get('year'), season: Number(get('season')), episode: Number(get('episode')), fid: Number(get('fid')), key: copy }
		});
	}
	return json({ segments: withFound(fromDatabases, found ?? []) });
};
