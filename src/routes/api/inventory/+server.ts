import { error, json } from '@sveltejs/kit';
import { INVENTORY_SOURCES, inventoryCheck } from '$lib/server/availability';
import { tmdbGet } from '$lib/server/metadata/tmdb';
import { liveChannels } from '$lib/server/sources/daddylive';
import { plutoLiveGuide } from '$lib/server/sources/pluto';
import { replayList } from '$lib/server/sources/replays';
import { officialInventoryCounts } from '$lib/server/sources/official';
import { tubiCatalogCounts } from '$lib/server/sources/tubi';
import { xumoCatalogCounts } from '$lib/server/sources/xumo';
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
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

type Details = {
	title?: string; name?: string; release_date?: string; first_air_date?: string; vote_count?: number;
	genres?: { id: number }[]; original_language?: string; imdb_id?: string; external_ids?: { imdb_id?: string };
	adult?: boolean; video?: boolean;
};

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	if (!on() || !LOOPBACK.has(getClientAddress())) error(404, 'Not found');
	const ask = await request.json();

	if (ask.do === 'sources') return json({ sources: INVENTORY_SOURCES });

	if (ask.do === 'details') {
		const kind = ask.kind === 'tv' ? 'tv' : 'movie';
		const found = await tmdbGet<Details>(`/${kind}/${Number(ask.id)}`, kind === 'tv' ? { append_to_response: 'external_ids' } : {});
		if (!found) return json({ missing: true });
		const date = (kind === 'movie' ? found.release_date : found.first_air_date) ?? '';
		return json({
			title: (kind === 'movie' ? found.title : found.name) ?? '',
			date,
			votes: found.vote_count ?? 0,
			anime: Boolean(found.genres?.some((g) => g.id === 16) && found.original_language === 'ja'),
			imdb: found.imdb_id ?? found.external_ids?.imdb_id ?? ''
		});
	}

	if (ask.do === 'check') {
		const kind = ask.kind === 'tv' ? 'tv' : 'movie';
		try {
			const answer = await inventoryCheck(String(ask.source), kind, Number(ask.id), String(ask.title), String(ask.year ?? ''), Boolean(ask.anime), String(ask.imdb ?? ''));
			return json({ answer });
		} catch (e) {
			return json({ answer: 'error', why: e instanceof Error ? e.message : String(e) });
		}
	}

	if (ask.do === 'extras') {
		// Things with no TMDB title: live channels and game replays, listed whole, plus each
		// listing-based source's own catalog size.
		const [daddy, pluto, replays, tubi, xumo] = await Promise.allSettled([
			liveChannels(), plutoLiveGuide(), replayList(), tubiCatalogCounts(), xumoCatalogCounts()
		]);
		const value = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);
		return json({
			items: {
				'DaddyLive channel': value(daddy)?.map((c) => ({ key: String(c.id), label: c.name, group: c.country })) ?? null,
				'Pluto TV channel': value(pluto)?.channels.map((c) => ({ key: c.id, label: c.name, group: c.category })) ?? null,
				'Sports replay': value(replays)?.map((r) => ({ key: r.id, label: r.title, group: r.league || r.sport })) ?? null
			},
			catalogs: { Tubi: value(tubi) ?? null, 'Xumo Play': value(xumo) ?? null, YouTube: officialInventoryCounts() }
		});
	}

	error(400, 'Unknown question');
};
