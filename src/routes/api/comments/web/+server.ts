import { json } from '@sveltejs/kit';
import { webReviews } from '$lib/server/webReviews';
import type { RequestHandler } from './$types';

/** `?kind=movie|tv|anime|manga&id=&title=`: what people wrote about it on other sites. */
export const GET: RequestHandler = async ({ url: { searchParams } }) =>
	json({ comments: await webReviews(searchParams.get('kind') ?? '', searchParams.get('id') ?? '', searchParams.get('title') ?? '') });
