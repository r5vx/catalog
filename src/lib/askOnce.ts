/**
 * One request, however many parts of the page ask for it.
 *
 * Pages ask the same thing more than once by accident: a title page asked for season 2 three
 * times, its episode names twice and its progress twice, because the episode list, the player and
 * the picker each ask on their own (2026-12-19). Nothing was wrong with any of them — they simply
 * don't know about each other. This sits in between: the first ask goes out, the rest wait for it.
 *
 * Answers that can't change (a season's episodes, their names) are also kept for a while, so going
 * back to a title you were just on shows it at once instead of asking again. Anything that *can*
 * change — progress, what's downloaded, who's online — is only shared while it's in the air
 * (`keepFor` left at 0), so nobody ever reads a stale answer.
 *
 * For the browser only. What's kept lives in this module, and on the server one copy of a module
 * is shared by everyone in the house — a TV and a phone would read each other's answers. Call it
 * from `$effect`, `onMount` or an event, never from a `load`.
 */

type AskOptions = {
	/** How long an answer stays good for, in ms. 0 (the default): share the asking, keep nothing. */
	keepFor?: number;
	/** The caller's own cancelling. It drops this caller only, never the shared request. */
	signal?: AbortSignal;
};

/** Long enough to cover a page's own setup and a trip there and back; short enough to stay honest. */
export const A_WHILE = 5 * 60 * 1000;

/**
 * For answers that do change, but not within one page settling down: two parts of a title page
 * loading a moment apart share one answer, while anything you actually do still shows at once.
 */
export const A_MOMENT = 10 * 1000;

const inFlight = new Map<string, Promise<Response>>();
const kept = new Map<string, { at: number; answer: Response }>();

/** Answers are small JSON, but a long session shouldn't collect them forever. */
const MOST_KEPT = 120;

function keep(url: string, answer: Response) {
	// Oldest out first (Map keeps insertion order), so this can't grow without end.
	if (kept.size >= MOST_KEPT) {
		const oldest = kept.keys().next();
		if (!oldest.done) kept.delete(oldest.value);
	}
	kept.set(url, { at: Date.now(), answer });
}

/**
 * A caller cancelling gets its own rejection; the shared request carries on for everyone else.
 * (Passing the signal to the real fetch would let one component's tidy-up cancel another's data.)
 */
function untilAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return work;
	if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
	return new Promise<T>((resolve, reject) => {
		const give = () => reject(new DOMException('Aborted', 'AbortError'));
		signal.addEventListener('abort', give, { once: true });
		work.then(resolve, reject).finally(() => signal.removeEventListener('abort', give));
	});
}

/**
 * Ask for `url` once. Every caller gets a Response of its own to read, so they don't take the
 * body from each other.
 */
export function askOnce(url: string, { keepFor = 0, signal }: AskOptions = {}): Promise<Response> {
	const saved = kept.get(url);
	if (saved && Date.now() - saved.at < keepFor) return untilAborted(Promise.resolve(saved.answer.clone()), signal);
	if (saved) kept.delete(url);

	let work = inFlight.get(url);
	if (!work) {
		work = fetch(url)
			.then((answer) => {
				// Only a good answer is worth keeping: a refusal or an error should be asked again.
				if (keepFor > 0 && answer.ok) keep(url, answer.clone());
				return answer;
			})
			.finally(() => inFlight.delete(url));
		inFlight.set(url, work);
	}

	return untilAborted(
		work.then((answer) => answer.clone()),
		signal
	);
}

/** After something is changed, so the next ask goes to the server. Everything, or one address. */
export function forgetAsked(url?: string) {
	if (url === undefined) kept.clear();
	else kept.delete(url);
}
