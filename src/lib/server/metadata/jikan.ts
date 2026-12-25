/** MyAnimeList through Jikan (free, no key): its answer, or null when it gave none. */
export async function jikan<T>(path: string, ms = 12_000): Promise<T | null> {
	try {
		const response = await fetch(`https://api.jikan.moe/v4/${path}`, {
			// (A plain name, nothing that says whose Catalog it is.)
			headers: { 'User-Agent': 'Catalog/4 (personal media library)', Accept: 'application/json' },
			signal: AbortSignal.timeout(ms)
		});
		return response.ok ? ((await response.json()) as T) : null;
	} catch {
		return null;
	}
}
