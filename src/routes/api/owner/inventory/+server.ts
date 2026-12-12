import { error, json } from '@sveltejs/kit';
import { requireOwner } from '$lib/server/ownerSession';
import { inventoryCsv, inventoryList, inventoryMissing, inventoryMissingCsv, inventoryReport, inventoryStatus, recheckSource, startInventory, stopInventory, today } from '$lib/server/inventory';
import type { RequestHandler } from './$types';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fresh = { headers: { 'Cache-Control': 'no-store' } };

/**
 * Settings → Owner's inventory. ?view=status (the scan as it goes), report (counts, ?day=),
 * list (?source=&day=&kind=&search=&offset=), csv (the same list as a file).
 */
export const GET: RequestHandler = async ({ url, cookies }) => {
	requireOwner(cookies);
	const view = url.searchParams.get('view') ?? 'status';
	const asked = url.searchParams.get('day') ?? '';
	const day = DAY.test(asked) ? asked : today();
	if (view === 'status') return json(inventoryStatus(), fresh);
	if (view === 'report') return json(await inventoryReport(day), fresh);
	const options = {
		source: url.searchParams.get('source') ?? 'any',
		day,
		kind: url.searchParams.get('kind') ?? '',
		search: url.searchParams.get('search') ?? ''
	};
	if (view === 'list') return json(inventoryList({ ...options, offset: Number(url.searchParams.get('offset')) || 0, limit: 100 }), fresh);
	if (view === 'csv') {
		const name = `catalog-inventory-${options.source.replace(/[^a-z0-9]+/gi, '-')}-${day}.csv`;
		return new Response(inventoryCsv(options), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` } });
	}
	const missingOptions = {
		maxRank: Number(url.searchParams.get('maxRank')) || 1000,
		kind: url.searchParams.get('kind') ?? '',
		search: url.searchParams.get('search') ?? '',
		checked: (url.searchParams.get('checked') === 'any' ? 'any' : 'major') as 'major' | 'any'
	};
	if (view === 'missing') return json(inventoryMissing({ ...missingOptions, offset: Number(url.searchParams.get('offset')) || 0, limit: 100 }), fresh);
	if (view === 'missing-csv') {
		const name = `catalog-missing-top-${missingOptions.maxRank}-${day}.csv`;
		return new Response(inventoryMissingCsv(missingOptions), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` } });
	}
	error(400, 'Unknown view');
};

/** { action: 'start', scope: 'top' | 'all' }, { action: 'stop' } or { action: 'recheck', source }. */
export const POST: RequestHandler = async ({ request, cookies }) => {
	requireOwner(cookies);
	const sent = (await request.json().catch(() => ({}))) as { action?: string; scope?: string; source?: string };
	if (sent.action === 'start') startInventory(sent.scope === 'all' ? 'all' : 'top');
	else if (sent.action === 'stop') stopInventory();
	else if (sent.action === 'recheck' && sent.source) return json({ ...inventoryStatus(), rechecking: recheckSource(sent.source) }, fresh);
	else error(400, 'Unknown action');
	return json(inventoryStatus(), fresh);
};
