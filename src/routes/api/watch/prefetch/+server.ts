import { json } from '@sveltejs/kit';
import { prefetchStreamUrls } from '$lib/server/showbox';
import { readSettings } from '$lib/server/settings';
import { parseAniwaveShareKey, warmAniwaveStream } from '$lib/server/sources/aniwave';
import { parseHianimeShareKey, warmHianimeStream } from '$lib/server/sources/hianime';
import { parseVidriftShareKey, vidriftStream } from '$lib/server/sources/vidrift';
import { movyStream, parseMovyShareKey } from '$lib/server/sources/movy';
import { vidfastStream, parseVidfastShareKey, confirmedVidfast } from '$lib/server/sources/vidfast';
import { riveStream, parseRiveShareKey, confirmedRive } from '$lib/server/sources/rive';
import { vixsrcStream, parseVixsrcShareKey, confirmedVixsrc } from '$lib/server/sources/vixsrc';
import { hydrahdStream, parseHydrahdShareKey, confirmedHydrahd } from '$lib/server/sources/hydrahd';
import type { RequestHandler } from '@sveltejs/kit';

export const POST: RequestHandler = async ({ request }) => {
	const { share_key, fids, check } = await request.json();
	if (!share_key || !Array.isArray(fids) || fids.length === 0) return json({ ok: false });

	// Aniwave's next episode: its link, fetched now so the episode starts at once.
	const aniwave = parseAniwaveShareKey(String(share_key));
	if (aniwave) {
		warmAniwaveStream(aniwave.id, aniwave.episode, aniwave.kind);
		return json({ ok: true });
	}
	const hianime = parseHianimeShareKey(String(share_key));
	if (hianime) {
		warmHianimeStream(hianime.mal, hianime.episode, hianime.kind);
		return json({ ok: true });
	}
	const what = parseVidfastShareKey(String(share_key));
	if (what) {
		if (check === true) {
			await vidfastStream(share_key);
			return json({ copy: confirmedVidfast(what)[0] ?? null });
		}
		vidfastStream(String(share_key)).catch(() => null);
		return json({ ok: true });
	}
	const riveWhat = parseRiveShareKey(String(share_key));
	if (riveWhat) {
		if (check === true) {
			await riveStream(share_key);
			return json({ copy: confirmedRive(riveWhat)[0] ?? null });
		}
		riveStream(String(share_key)).catch(() => null);
		return json({ ok: true });
	}
	const vixsrcWhat = parseVixsrcShareKey(String(share_key));
	if (vixsrcWhat) {
		if (check === true) {
			await vixsrcStream(share_key);
			return json({ copy: confirmedVixsrc(vixsrcWhat)[0] ?? null });
		}
		vixsrcStream(String(share_key)).catch(() => null);
		return json({ ok: true });
	}
	const hydrahdWhat = parseHydrahdShareKey(String(share_key));
	if (hydrahdWhat) {
		if (check === true) {
			await hydrahdStream(share_key);
			return json({ copy: confirmedHydrahd(hydrahdWhat)[0] ?? null });
		}
		hydrahdStream(String(share_key)).catch(() => null);
		return json({ ok: true });
	}
	// 7Movies' and Movy's next episode too (each keeps its link a while: 20 and 40 minutes).
	// Without this, Next Episode on either waited on their whole lookup, ~10–30 s.
	if (parseVidriftShareKey(String(share_key))) {
		vidriftStream(String(share_key)).catch(() => null);
		return json({ ok: true });
	}
	if (parseMovyShareKey(String(share_key))) {
		movyStream(String(share_key)).catch(() => null);
		return json({ ok: true });
	}
	if (String(share_key).includes(':')) return json({ ok: false });

	const { febboxToken } = readSettings();
	if (!febboxToken) return json({ ok: false });

	prefetchStreamUrls(share_key, fids.map(Number), febboxToken);
	return json({ ok: true });
};
