import { onThisComputer } from '$lib/server/profile';
import { error, json } from '@sveltejs/kit';
import { INVENTORY_SOURCES, inventoryCheck } from '$lib/server/availability';
import { ownTitles } from '$lib/server/inventoryOwn';
import { tmdbFind } from '$lib/server/metadata/tmdb';
import { daddyLive } from '$lib/server/sources/daddylive';
import { plutoLiveGuide } from '$lib/server/sources/pluto';
import { replayList } from '$lib/server/sources/replays';
import { officialInventoryCounts } from '$lib/server/sources/official';
import { tubiCatalogCounts } from '$lib/server/sources/tubi';
import { xumoCatalogCounts } from '$lib/server/sources/xumo';
import { kaaCatalogCount } from '$lib/server/sources/kickassanime';
import { locCatalogCounts } from '$lib/server/sources/libraryOfCongress';
import { nfbCatalogCounts } from '$lib/server/sources/nfb';
import { arteCatalogCounts } from '$lib/server/sources/arte';
import type { RequestHandler } from './$types';

/**
 * The inventory scan's questions (scripts/inventory/inventory.mjs). Only on a Catalog server the
 * scan starts itself, with CATALOG_INVENTORY=1 and its own library; everywhere else it isn't there.
 */
const on = () => process.env.CATALOG_INVENTORY === '1';

// The Catalog that started this server went (closed, updated, crashed): this one goes too.
const parent = Number(process.env.CATALOG_INVENTORY_PARENT);
if (on() && parent) {
	setInterval(() => {
		try {
			process.kill(parent, 0);
		} catch {
			process.exit(0);
		}
	}, 5000).unref();
}

type Details = {
	title?: string; name?: string; release_date?: string; first_air_date?: string; vote_count?: number;
	genres?: { id: number }[]; original_language?: string; imdb_id?: string; external_ids?: { imdb_id?: string };
	adult?: boolean; video?: boolean;
};

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	if (!on() || !onThisComputer({ request, getClientAddress })) error(404, 'Not found');
	const ask = await request.json();

	if (ask.do === 'sources') return json({ sources: INVENTORY_SOURCES });

	if (ask.do === 'details') {
		const kind = ask.kind === 'tv' ? 'tv' : 'movie';
		const found = await tmdbFind<Details>(`/${kind}/${Number(ask.id)}`, kind === 'tv' ? { append_to_response: 'external_ids' } : {});
		// Only when TMDB says so: a moment offline used to put titles down as gone, for good.
		if (found === 'missing') return json({ missing: true });
		if (!found) error(503, "TMDB didn't answer");
		const date = (kind === 'movie' ? found.release_date : found.first_air_date) ?? '';
		return json({
			title: (kind === 'movie' ? found.title : found.name) ?? '',
			date,
			votes: found.vote_count ?? 0,
			anime: Boolean(found.genres?.some((g) => g.id === 16) && found.original_language === 'ja'),
			imdb: found.imdb_id ?? found.external_ids?.imdb_id ?? ''
		});
	}

	if (ask.do === 'own') return json({ titles: await ownTitles(String(ask.source)) });

	if (ask.do === 'check') {
		const kind = ask.kind === 'tv' ? 'tv' : 'movie';
		try {
			const answer = await inventoryCheck(String(ask.source), kind, Number(ask.id), String(ask.title), String(ask.year ?? ''), Boolean(ask.anime), String(ask.imdb ?? ''), String(ask.original ?? ''));
			return json({ answer });
		} catch (e) {
			return json({ answer: 'error', why: e instanceof Error ? e.message : String(e) });
		}
	}

	if (ask.do === 'extras') {
		// Things with no TMDB title: live channels, game replays, and Manga & Webtoons catalog sizes.
		const mangaTotals = async () => {
			const mdCount = (qs: string) => fetch(`https://api.mangadex.org/manga?limit=0&contentRating[]=safe&contentRating[]=suggestive&${qs}`, {
				headers: { 'User-Agent': 'Catalog/1.0 (+https://github.com/r5vx/catalog)' },
				signal: AbortSignal.timeout(10_000)
			}).then((r) => (r.ok ? r.json() : null)).then((d) => Number(d?.total) || 0).catch(() => 0);
			const [mangaCount, krCount, cnCount, atsuCount] = await Promise.all([
				mdCount('originalLanguage[]=ja'),
				mdCount('originalLanguage[]=ko'),
				mdCount('originalLanguage[]=zh&originalLanguage[]=zh-hk'),
				fetch('https://atsu.moe/collections/manga/documents/search?q=*&query_by=title&filter_by=isAdult:=false&per_page=1', {
					headers: { Accept: 'application/json' },
					signal: AbortSignal.timeout(8_000)
				}).then((r) => (r.ok ? r.json() : null)).then((d) => Number(d?.found) || 0).catch(() => 0)
			]);
			const webtoonCount = krCount + cnCount;
			return { mangaCount, webtoonCount, atsuCount, total: mangaCount + webtoonCount };
		};
		const [daddy, pluto, replays, tubi, xumo, mangaStats, kaa, nfb, arte] = await Promise.allSettled([
			daddyLive.channels(),
			plutoLiveGuide(),
			replayList(),
			tubiCatalogCounts(),
			xumoCatalogCounts(),
			mangaTotals(),
			kaaCatalogCount(),
			nfbCatalogCounts(90_000),
			arteCatalogCounts(90_000)
		]);
		const value = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);
		const m = value(mangaStats);
		return json({
			items: {
				'DaddyLive channel': value(daddy)?.map((c) => ({ key: String(c.id), label: c.name, group: c.country })) ?? null,
				'Pluto TV channel': value(pluto)?.channels.map((c) => ({ key: c.id, label: c.name, group: c.category })) ?? null,
				'Sports replay': value(replays)?.map((r) => ({ key: r.id, label: r.title, group: r.league || r.sport })) ?? null
			},
			catalogs: {
				Tubi: value(tubi) ?? null,
				'Xumo Play': value(xumo) ?? null,
				'Library of Congress': locCatalogCounts(),
				NFB: value(nfb) ?? null,
				ARTE: value(arte) ?? null,
				YouTube: officialInventoryCounts(),
				'Manga & Webtoons': m && m.total > 0
					? { manga: m.mangaCount, webtoons: m.webtoonCount, total: m.total }
					: null,
				...(m && m.atsuCount > 0 ? { Atsumaru: { titles: m.atsuCount } } : {}),
				...(value(kaa) ? { KickAssAnime: { entries: value(kaa)! } } : {})
			}
		});
	}

	error(400, 'Unknown question');
};
