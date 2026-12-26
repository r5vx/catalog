import { json } from '@sveltejs/kit';
import { mangaComments } from '$lib/server/mangaComments';
import { byTurns, webReviews } from '$lib/server/webReviews';
import type { RequestHandler } from './$types';

/**
 * `?kind=movie|tv|anime|manga&id=&title=`: what people wrote about it on other sites. A manga's `year` and `edition` can
 * come along; `kind=chapter` with its `number` (or its `label`, when it has none) is about that chapter alone.
 */
export const GET: RequestHandler = async ({ url: { searchParams } }) => {
	const given = (name: string) => (searchParams.get(name) ?? '').trim();
	const [kind, id, title] = [given('kind'), given('id'), given('title')];
	if (kind !== 'manga' && kind !== 'chapter') return json({ comments: await webReviews(kind, id, title) });
	const about = { title, year: Number(given('year')) || undefined, edition: given('edition') || undefined, metaId: Number(id) || undefined };
	if (kind === 'chapter') {
		const number = given('number') === '' ? null : Number(given('number'));
		const label = given('label');
		if (number === null ? !label : !Number.isFinite(number)) return json({ comments: [] });
		return json({ comments: await mangaComments({ ...about, chapter: { number, label } }) });
	}
	return json({ comments: byTurns(...(await Promise.all([webReviews(kind, id, title), mangaComments(about)]))) });
};
