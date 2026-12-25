import { checkWatchable, type SourceCheck } from './watchCheck';

/**
 * Whether a title can be watched, for its page (the computer's, the phone's and the TV's): asked as it opens, so Watch only
 * shows when there's something to play, and again once a site's security check was passed.
 */
export class TitleCheck {
	/** Null until it's known. (Another title starts at null: one page's Watch and Download stayed up on the next one's.) */
	available = $state<boolean | null>(null);
	/** Every source, and how far its check is. */
	sources = $state.raw<SourceCheck[]>([]);
	/** Still only in cinemas: a copy online is likely recorded in one. */
	inCinemas = $state(false);
	#again = $state(0);

	/** `title`: null for one that isn't out. (Kept as text: the same title in a page that's asked for again isn't checked again.) */
	constructor(title: () => { title: string; type: string; year?: number | string | null; tmdb?: string } | null) {
		const what = $derived.by(() => {
			const now = title();
			return now?.title ? new URLSearchParams({ title: now.title, type: now.type, year: String(now.year ?? ''), tmdb: now.tmdb ?? '' }).toString() : '';
		});
		$effect(() => {
			void what;
			this.available = null;
		});
		$effect(() => {
			void this.#again;
			this.sources = [];
			this.inCinemas = false;
			if (!what) return;
			return checkWatchable(new URLSearchParams(what), (available, sources, inCinemas) => Object.assign(this, { available, sources, inCinemas }));
		});
	}

	again = () => {
		this.#again++;
	};
}
