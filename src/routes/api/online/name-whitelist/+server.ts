import { requireOwner } from '$lib/server/ownerSession';
import { json } from '@sveltejs/kit';
import { cloud } from '$lib/server/online';
import { readSettings, updateSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

type WhitelistEntry = { name: string; added: number };

function readLocal(): WhitelistEntry[] {
	try {
		const raw = (readSettings() as Record<string, string | undefined>).nameWhitelist;
		const parsed = raw ? JSON.parse(raw) : [];
		if (Array.isArray(parsed)) {
			const list = parsed
				.map((x) => (typeof x === 'string' ? { name: x.toLowerCase(), added: 0 } : x))
				.filter((x): x is WhitelistEntry => !!x && typeof x.name === 'string');
			if (!list.some((x) => x.name === 'faglord')) list.unshift({ name: 'faglord', added: 0 });
			return list;
		}
	} catch {}
	return [{ name: 'faglord', added: 0 }];
}

function writeLocal(list: WhitelistEntry[]) {
	updateSettings({ nameWhitelist: JSON.stringify(list) } as Record<string, string>);
}

export const GET: RequestHandler = async ({ cookies }) => {
	requireOwner(cookies);
	const remote = await cloud<{ names?: WhitelistEntry[] }>('/v1/owner/name-whitelist', { admin: true });
	if (remote.ok && remote.data?.names) {
		const merged = [...remote.data.names];
		if (!merged.some((x) => x.name === 'faglord')) merged.push({ name: 'faglord', added: 0 });
		writeLocal(merged);
		return json({ names: merged, online: true });
	}
	return json({ names: readLocal(), online: false });
};

export const POST: RequestHandler = async ({ request, cookies }) => {
	requireOwner(cookies);
	const body = (await request.json().catch(() => ({}))) as { name?: string };
	const clean = (body.name ?? '').trim().toLowerCase().slice(0, 60);
	if (!clean) return json({ error: 'Enter a display name' }, { status: 400 });
	const local = readLocal().filter((x) => x.name !== clean);
	local.unshift({ name: clean, added: Date.now() });
	writeLocal(local);
	const remote = await cloud<{ names?: WhitelistEntry[] }>('/v1/owner/name-whitelist', {
		method: 'POST',
		admin: true,
		body: { name: clean }
	});
	return json({ names: remote.ok && remote.data?.names ? remote.data.names : local, online: remote.ok });
};

export const DELETE: RequestHandler = async ({ url, cookies }) => {
	requireOwner(cookies);
	const clean = (url.searchParams.get('name') ?? '').trim().toLowerCase();
	if (!clean) return json({ error: 'Missing name' }, { status: 400 });
	const local = readLocal().filter((x) => x.name !== clean);
	writeLocal(local);
	const remote = await cloud<{ names?: WhitelistEntry[] }>(
		`/v1/owner/name-whitelist?name=${encodeURIComponent(clean)}`,
		{ method: 'DELETE', admin: true }
	);
	return json({ names: remote.ok && remote.data?.names ? remote.data.names : local, online: remote.ok });
};
