import { readSettings, updateSettings } from '$lib/server/settings';
import { verifyTmdbKey } from '$lib/server/metadata/tmdb';
import { verifyOmdbKey } from '$lib/server/metadata/omdb';
import { watchRegion, detectedRegion } from '$lib/server/metadata/providers';
import { fail } from '@sveltejs/kit';
import { addFebboxAccount, febboxAccounts, removeFebboxAccount } from '$lib/server/febboxAccounts';
import { febboxFlow, isSignedIn } from '$lib/server/febboxFlow';
import { hasRunOut } from '$lib/server/showboxSignin';
import { DEBRID_SERVICES, checkDebridKey, debridSetting, serviceName } from '$lib/server/sources/debrid';
import { addAddon, addonSite, raiseAddon, readAddon, removeAddon, savedAddons } from '$lib/server/sources/addons';
import { checkNyaaWishes, nyaaWishes, removeNyaaWish } from '$lib/server/sources/nyaa';
import type { PageServerLoad, Actions } from './$types';

/** A Febbox key as it was pasted: the whole sign-in, or only its "ui" part, which is what most guides copy. */
function pastedKey(data: FormData): string {
	const key = String(data.get('febboxKey') ?? '').trim().replace(/^cookie:\s*/i, '');
	return !key || key.includes('=') ? key : `ui=${key}`;
}

export const load: PageServerLoad = async () => {
	const settings = readSettings();
	// Every Febbox account, with how much of today's fast video each has used (only read here,
	// kept a few minutes by febboxFlow.ts).
	const accounts = await Promise.all(
		febboxAccounts().map(async (account) => ({
			key: account.key,
			main: account.main,
			name: account.name,
			expired: hasRunOut(account.token),
			flow: await febboxFlow(account.token).catch(() => null)
		}))
	);

	return {
		tmdbKeySaved: Boolean(settings.tmdbApiKey),
		omdbKeySaved: Boolean(settings.omdbApiKey),
		febboxKeySaved: Boolean(settings.febboxToken),
		febboxToken: settings.febboxToken ?? '',
		febboxAccounts: accounts,
		// (Never the key itself: only whether one is saved, and for which service.)
		debrid: {
			on: Boolean(debridSetting()),
			service: debridSetting()?.service ?? '',
			name: serviceName(debridSetting()?.service ?? ''),
			services: DEBRID_SERVICES
		},
		// Stremio addons: never their links, which can hold someone's keys; only the site.
		addons: savedAddons().map((a) => ({ key: a.key, name: a.name, site: addonSite(a), movies: a.streams !== false && a.movies, shows: a.streams !== false && a.shows, lists: (a.catalogs ?? []).length })),
		nyaa: settings.nyaa === '1',
		// Episodes picked on Nyaa while nobody was sharing them, looked for again every 6 hours.
		nyaaWishes: nyaaWishes().map((w) => ({ shareKey: w.shareKey, name: w.name, season: w.season, episode: w.episode, state: w.state, note: w.note })),
		region: settings.watchRegion ?? '',
		detectedRegion: detectedRegion()
	};
};

export const actions: Actions = {
	saveTmdb: async ({ request }) => {
		const key = String((await request.formData()).get('tmdbApiKey') ?? '').trim();

		if (!key) return fail(400, { tmdbError: 'Paste your key first.' });

		const check = await verifyTmdbKey(key);
		if (!check.ok) return fail(400, { tmdbError: check.message });

		updateSettings({ tmdbApiKey: key });
		return { tmdbOk: check.message };
	},

	removeTmdb: async () => {
		updateSettings({ tmdbApiKey: undefined });
		return { tmdbOk: 'Key removed. Anime search still works.' };
	},

	saveOmdb: async ({ request }) => {
		const key = String((await request.formData()).get('omdbApiKey') ?? '').trim();

		if (!key) return fail(400, { omdbError: 'Paste your key first.' });

		const check = await verifyOmdbKey(key);
		if (!check.ok) return fail(400, { omdbError: check.message });

		updateSettings({ omdbApiKey: key });
		return { omdbOk: check.message };
	},

	removeOmdb: async () => {
		updateSettings({ omdbApiKey: undefined });
		return { omdbOk: 'Key removed. TMDB scores still show.' };
	},

	saveRegion: async ({ request }) => {
		const value = String((await request.formData()).get('watchRegion') ?? '')
			.trim()
			.toUpperCase();

		if (value && !/^[A-Z]{2}$/.test(value)) {
			return fail(400, { regionError: "That isn't a country code." });
		}

		updateSettings({ watchRegion: value || undefined });
		return { regionOk: true };
	},

	saveFebbox: async ({ request }) => {
		const key = pastedKey(await request.formData());
		if (!key) return fail(400, { febboxError: 'Paste a key first.' });

		const signedIn = await isSignedIn(key);
		if (signedIn === false) return fail(400, { febboxError: "That key isn't logged in to Febbox." });
		updateSettings({ febboxToken: key });
		return { febboxOk: signedIn ? 'Key saved.' : "Key saved. Febbox couldn't be reached to check it." };
	},

	removeFebbox: async () => {
		updateSettings({ febboxToken: undefined });
		return { febboxOk: 'Key removed.' };
	},

	saveFebboxMore: async ({ request }) => {
		const key = pastedKey(await request.formData());
		if (!key) return fail(400, { moreError: 'Paste a key first.' });
		const result = await addFebboxAccount(key);
		if (result === 'refused') return fail(400, { moreError: "That key isn't logged in to Febbox." });
		if (result === null) return fail(400, { moreError: "Febbox couldn't be reached. Try again in a minute." });
		return { moreOk: result === 'same' ? 'That account was already here.' : 'Account added.' };
	},

	// A debrid key is checked with its service before it's saved (who it belongs to, and that it's paid up).
	saveDebrid: async ({ request }) => {
		const data = await request.formData();
		const service = String(data.get('debridService') ?? '');
		const key = String(data.get('debridKey') ?? '').trim();
		const known = DEBRID_SERVICES.find((s) => s.id === service);
		if (!known) return fail(400, { debridError: 'Pick a service.' });
		if (!key) return fail(400, { debridError: 'Paste your key first.' });
		const check = await checkDebridKey(known.id, key);
		if (!check.ok) return fail(400, { debridError: check.message });
		updateSettings({ debridService: known.id, debridKey: key });
		return { debridOk: `${known.name} · ${check.message}` };
	},

	addAddon: async ({ request }) => {
		const link = String((await request.formData()).get('addonLink') ?? '').trim();
		if (!link) return fail(400, { addonError: 'Paste the addon link first.' });
		const read = await readAddon(link);
		if ('error' in read) return fail(400, { addonError: read.error });
		addAddon(read.addon);
		return { addonOk: `${read.addon.name} added.` };
	},

	removeAddon: async ({ request }) => {
		removeAddon(String((await request.formData()).get('key') ?? ''));
		return { addonOk: 'Addon removed.' };
	},

	raiseAddon: async ({ request }) => {
		raiseAddon(String((await request.formData()).get('key') ?? ''));
		return {};
	},

	// Nyaa's torrents (sources/nyaa.ts): on or off. Only through a debrid service: never torrented from here.
	saveNyaa: async ({ request }) => {
		const on = (await request.formData()).get('nyaa') === '1';
		if (on && !debridSetting()) return { nyaaOk: 'Nyaa needs a debrid service first.' };
		updateSettings({ nyaa: on ? '1' : undefined });
		return { nyaaOk: on ? 'Nyaa is on.' : 'Nyaa is off.' };
	},
	removeNyaaWish: async ({ request }) => {
		removeNyaaWish(String((await request.formData()).get('shareKey') ?? ''));
		return {};
	},
	checkNyaaWishes: async () => {
		// Waited on for up to a minute; a longer check carries on and shows next time.
		await Promise.race([checkNyaaWishes(true), new Promise((r) => setTimeout(r, 60_000))]);
		return { nyaaOk: 'Looked again.' };
	},
	removeDebrid: async () => {
		updateSettings({ debridService: undefined, debridKey: undefined });
		return { debridOk: 'Debrid key removed.' };
	},

	removeFebboxMore: async ({ request }) => {
		removeFebboxAccount(String((await request.formData()).get('key') ?? ''));
		return { moreOk: 'Account removed.' };
	}
};
