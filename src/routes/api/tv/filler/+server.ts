import { json, error } from '@sveltejs/kit';
import { fillerMarks } from '$lib/server/metadata/filler';
import type { RequestHandler } from './$types';

/** Filler and recap episodes of one anime season: ?title=&year=&before=<episodes in the seasons before>&count=<in this one> */
export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title')?.trim();
	const before = Number(url.searchParams.get('before'));
	const count = Number(url.searchParams.get('count'));
	if (!title || !Number.isInteger(before) || before < 0 || !Number.isInteger(count) || count < 1) error(400, 'Which episodes?');
	return json({ marks: await fillerMarks(title, url.searchParams.get('year') ?? '', before, Math.min(count, 2500)) });
};
