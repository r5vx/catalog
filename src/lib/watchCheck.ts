/** `skipped`: not asked, or called off, because another source had it. */
export type SourceCheck = {
	alfaMaintenance?: boolean;
	pilotListed?: boolean;
	tmdb?: string;
	name: string;
	state: 'checking' | 'yes' | 'no' | 'listed' | 'skipped' | 'refused' | 'unanswered';
	reason?: 'rate limited' | 'timeout' | 'no answer' | 'load failed' | 'host timed out (522)' | 'playlist unavailable' | 'video refused' | 'verification required' | 'unsupported API' | 'Cloudflare check failed' | 'video unavailable';
	/** Listed on the site, but only playable there (e.g. DRM-protected YouTube Movies): not a Catalog copy. */
	externalOnly?: boolean;
};

export function watchableSource(source: SourceCheck) {
	return source.state === 'yes' || (source.state === 'listed' && source.name === 'YouTube' && !source.externalOnly);
}

/**
 * The Watch button's check, as it goes: asks the computer every second where each source's
 * check is at (/api/watch/available?now=1), until every source has answered (the button can
 * turn to Watch before that; the row shows which sources have it). `onChange` gets the
 * answer so far (null while checking) and each source's progress. Returns a function that stops
 * asking (for when the page changes).
 */
export function checkWatchable(
	params: URLSearchParams,
	onChange: (available: boolean | null, sources: SourceCheck[], inCinemas: boolean) => void
): () => void {
	let stopped = false;
	// Asked a few more times for "only in cinemas" when TMDB hasn't answered yet.
	let cinemaTries = 5;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const query = new URLSearchParams(params);
	query.set('now', '1');
	query.set('opening', '1');
	const ask = async () => {
		try {
			const answer: { available: boolean | null; sources?: SourceCheck[]; inCinemas?: boolean } = await fetch(`/api/watch/available?${query}`).then((r) => r.json());
			if (stopped) return;
			query.delete('opening');
			const sources = answer.sources ?? [];
			onChange(answer.available, sources, Boolean(answer.inCinemas));
			const cinemaWait = answer.inCinemas === undefined && cinemaTries-- > 0;
			const checking = sources.some((s) => s.state === 'checking');
			// All sources have settled (even if some timed out): don't keep re-asking forever.
			if (answer.available !== null && !checking && !cinemaWait) return;
			if (sources.length && !checking && !cinemaWait) return;
			// While nothing can be played yet, ask quickly (the local answer is tiny) so the Watch
			// button appears as soon as the first source says yes. Once it does, the rest of the
			// source row's checks can finish at a calmer pace.
			if (answer.available !== true && !sources.some(watchableSource)) {
				timer = setTimeout(ask, 250);
				return;
			}
		} catch {
			if (stopped) return;
		}
		timer = setTimeout(ask, 1000);
	};
	ask();
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}
