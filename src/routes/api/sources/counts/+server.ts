import { json } from '@sveltejs/kit';
import { tubiCatalogCounts } from '$lib/server/sources/tubi';
import { xumoCatalogCounts } from '$lib/server/sources/xumo';
import { plutoLiveGuide } from '$lib/server/sources/pluto';
import { daddyLive } from '$lib/server/sources/daddylive';
import { officialInventoryCounts } from '$lib/server/sources/official';
import { locCatalogCounts } from '$lib/server/sources/libraryOfCongress';
import { nfbCatalogCounts } from '$lib/server/sources/nfb';
import { arteCatalogCounts } from '$lib/server/sources/arte';

let saved: { until: number; data: Record<string, unknown> } | undefined;
let pending: Promise<Record<string, unknown>> | undefined;

async function collect() {
	const counts = await Promise.allSettled([
		tubiCatalogCounts(),
		xumoCatalogCounts(),
		plutoLiveGuide().then(({ channels }) => channels.length ? { channels: channels.length } : undefined),
		daddyLive.channels().then((channels) => channels.length ? { channels: channels.length } : undefined),
		nfbCatalogCounts(),
		arteCatalogCounts()
	]);
	const names = ['Tubi', 'Xumo Play', 'Pluto TV', 'DaddyLive', 'NFB', 'ARTE'];
	return { YouTube: officialInventoryCounts(), 'Library of Congress': locCatalogCounts(), ...Object.fromEntries(counts.flatMap((count, i) =>
		count.status === 'fulfilled' && count.value ? [[names[i], count.value]] : []
	)) };
}

export async function GET() {
	if (!saved || Date.now() >= saved.until) {
		pending ??= collect().finally(() => { pending = undefined; });
		const data = await pending;
		saved = { data, until: Date.now() + 10 * 60_000 };
	}
	return json(saved.data, { headers: { 'cache-control': 'private, max-age=120' } });
}
