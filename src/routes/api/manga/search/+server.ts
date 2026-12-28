import { json } from '@sveltejs/kit';
import { filteredManga } from '$lib/server/mangaMetadata';
import { mangaInLibrary } from '$lib/server/mangaProgress';
import { mangaTitleKey } from '$lib/manga';
import { contentVisibility } from '$lib/server/contentVisibility';
import type { RequestHandler } from './$types';

/** Manga, manhwa and manhua for the Add page: ?q= (AniList, as Browse → Manga & Webtoons searches). */
export const GET: RequestHandler = async ({ url }) => {
	if (contentVisibility().hideManga) return json({ results: [] });
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 120);
	if (q.length < 2) return json({ results: [] });
	const found = await filteredManga({ query: q, genre: '', kind: '', status: '', yearFrom: 0, yearTo: 0, sort: '', page: 1 }).catch(() => null);
	const { names, ids } = mangaInLibrary();
	const results = (found?.results ?? []).slice(0, 18).map((m) => ({
		key: `manga:${m.id}`,
		metaId: m.id,
		title: m.title,
		year: m.year ?? null,
		kind: m.kind || 'Manga',
		posterUrl: m.cover || m.fallbackCover || null,
		chapters: m.chapters ?? null,
		inLibrary: ids.includes(m.id) || names.includes(mangaTitleKey(m.title))
	}));
	return json({ results });
};
