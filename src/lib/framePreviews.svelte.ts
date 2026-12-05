type Manifest = { key: string; addresses: string[] };
const storageKey = 'catalog-freeze-previews';
const kept = $state<{ manifest?: Manifest }>({});
let decoded: HTMLImageElement[] = [];
let started = false;
let latest = '';

export function framePreviews(key: string) {
	return kept.manifest?.key === key ? kept.manifest.addresses : [];
}

export async function rememberFramePreviews(manifest: Manifest) {
	if (!manifest.addresses.length || kept.manifest?.key === manifest.key) return;
	latest = manifest.key;
	const images = await Promise.all(manifest.addresses.slice(0, 3).map(async (src) => {
		const image = new Image();
		image.src = src;
		return image.decode().then(() => image, () => null);
	}));
	if (latest !== manifest.key || images.some((image) => !image)) return;
	decoded = images.filter((image) => image !== null);
	kept.manifest = { key: manifest.key, addresses: decoded.map((image) => image.src) };
	try { localStorage.setItem(storageKey, JSON.stringify(kept.manifest)); } catch {}
}

export function preloadFramePreviews() {
	if (started) return;
	started = true;
	try {
		const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Manifest | null;
		if (saved && typeof saved.key === 'string' && Array.isArray(saved.addresses)) void rememberFramePreviews(saved);
	} catch {}
	void fetch('/api/games/movie/previews', { priority: 'low' })
		.then((response) => response.ok ? response.json() : null)
		.then((manifest: Manifest | null) => manifest && rememberFramePreviews(manifest))
		.catch(() => {});
}
