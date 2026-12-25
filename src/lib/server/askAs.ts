/**
 * For a route that asks this same Catalog something for the device asking it (the Roku's routes): the
 * device's PIN cookie and name go along, so it's answered as that device. The cookie is for Catalog
 * only: `headersFor` leaves it out for any other site's address.
 */
export function askAs({ request, url }: { request: Request; url: URL }) {
	const name = { 'user-agent': request.headers.get('user-agent') ?? '' };
	const cookie = request.headers.get('cookie');
	const known: Record<string, string> = cookie ? { ...name, cookie } : name;

	const headersFor = (address: URL): Record<string, string> => (address.origin === url.origin ? known : name);

	/** What `path` answers (with a `body`, it's posted); null when it doesn't, or takes longer than `ms`. */
	const ask = <T>(path: string, { ms = 60_000, body, until = [] }: { ms?: number; body?: unknown; until?: AbortSignal[] } = {}): Promise<T | null> =>
		fetch(new URL(path, url.origin), {
			...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
			headers: body ? { ...known, 'Content-Type': 'application/json' } : known,
			signal: AbortSignal.any([AbortSignal.timeout(ms), ...until])
		})
			.then((r) => (r.ok ? (r.json() as Promise<T>) : null))
			.catch(() => null);

	return { ask, headersFor };
}
