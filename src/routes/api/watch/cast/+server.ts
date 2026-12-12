import { json, error, type RequestHandler } from '@sveltejs/kit';
import { fetchCast, fetchEpisodeCast } from '$lib/server/metadata/tmdb';
import { anilistResting, anilistSaidWait } from '$lib/server/metadata/anilistNodes';

type DubCastMember = { id: null; sourceId: string; source: 'anilist'; name: string; character: string; photo: string | null };
const dubCastCache = new Map<string, { until: number; list: DubCastMember[] }>();

async function fetchAnilistDubCast(title: string): Promise<DubCastMember[]> {
	const key = title.toLowerCase();
	const hit = dubCastCache.get(key);
	if (hit && hit.until > Date.now()) return hit.list;
	if (anilistResting()) return [];

	const body = JSON.stringify({
		query: `query($search:String){ Media(search:$search, type:ANIME){ characters(sort:ROLE, perPage:25){ edges{ node{ name{ full } } voiceActors(language:ENGLISH){ id name{ full } image{ large medium } } } } } }`,
		variables: { search: title }
	});
	try {
		const res = await fetch('https://graphql.anilist.co', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body,
			signal: AbortSignal.timeout(10_000)
		});
		if (res.status === 429) {
			anilistSaidWait(res);
			return [];
		}
		if (!res.ok) return [];
		const edges = (await res.json())?.data?.Media?.characters?.edges ?? [];
		const list: DubCastMember[] = [];
		const seen = new Set<string>();
		for (const edge of edges) {
			const actor = edge?.voiceActors?.[0];
			const charName = edge?.node?.name?.full ?? '';
			if (!actor?.id || !actor?.name?.full) continue;
			const dedupe = `${actor.id}:${charName}`;
			if (seen.has(dedupe)) continue;
			seen.add(dedupe);
			list.push({
				id: null,
				sourceId: `anilist:${actor.id}`,
				source: 'anilist',
				name: actor.name.full,
				character: charName,
				photo: actor.image?.large ?? actor.image?.medium ?? null
			});
		}
		dubCastCache.set(key, { until: Date.now() + 6 * 3600 * 1000, list });
		return list;
	} catch {
		return [];
	}
}

/** Answers kept for 6 hours (by the whole question): a second look at the cast needs no birthday lookups. */
const castAnswers = new Map<string, { until: number; list: unknown[] }>();

export const GET: RequestHandler = async ({ url }) => {
	const asked = url.searchParams.toString();
	const kept = castAnswers.get(asked);
	if (kept && kept.until > Date.now()) return json(kept.list);
	const list = await castFor(url);
	if (list.length) {
		if (castAnswers.size > 300) castAnswers.delete(castAnswers.keys().next().value!);
		castAnswers.set(asked, { until: Date.now() + 6 * 3600 * 1000, list });
	}
	return json(list);
};

async function castFor(url: URL): Promise<unknown[]> {
	const title = url.searchParams.get('title')?.trim();
	const type = (url.searchParams.get('type') ?? 'movie') as 'movie' | 'tv';
	const season = Number(url.searchParams.get('season') ?? 0);
	const episode = Number(url.searchParams.get('episode') ?? 0);
	const id = Number(url.searchParams.get('tmdb'));
	const tmdbId = id > 0 && Number.isSafeInteger(id) ? id : undefined;
	const date = url.searchParams.get('date') ?? '';
	const lang = url.searchParams.get('lang') ?? '';
	const strict = url.searchParams.get('strict') === '1';

	if (!title) error(400, 'Missing title');

	if (lang === 'en') {
		const dub = await fetchAnilistDubCast(title);
		if (dub.length || strict) return dub;
	}

	return type === 'tv' && season > 0 && episode > 0
		? await fetchEpisodeCast(title, season, episode, tmdbId, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '')
		: await fetchCast(title, type, tmdbId);
}
