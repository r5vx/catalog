/**
 * A show's episodes on a title's page, the same for the computer's and phones' row (EpisodePicker.svelte) and the TV's
 * (routes/tv/title): its seasons, the one that's open with its episodes, the show's films, an anime's filler and recaps,
 * and ticking episodes off by hand.
 *
 * TMDB's seasons are there at once. The player's own list is asked for a second later, so flicking through titles doesn't
 * ask Showbox about each one, and again while the answer says it isn't complete. Where it numbers the show its own way
 * (Bleach is 2 seasons on TMDB, 18 in the player) its seasons take over, so picking one opens exactly that one.
 */
import { untrack } from 'svelte';
import { fillerIn } from './episodeMarks';
import { filmsBeside, sameSeasons } from './inlineExtras';
import { isAfter, type Place } from './progress';
import { save } from './save.svelte';
import { playerSeason, tmdbSeason, type SeasonEpisode } from './seasonEpisodes';
import type { PlayerList } from './server/tvEpisodes';

export type Film = {
	id: number;
	title: string;
	year: number | null;
	date?: string;
	backdrop: string | null;
	poster: string | null;
	overview: string;
	watched?: boolean;
	/** The library says it's completed, which only the library can change: no "Mark as not watched" here. */
	completed?: boolean;
};
type Season = { number: number; count: number };
/** What a page knows of its show to begin with (showStart in src/lib/server/tvEpisodes.ts). */
export type ShowStart = {
	/** `season`: the one to open on. */
	show: { showId: number; seasons: Season[]; season: number };
	/** What it plays under. */
	playTitle: string;
	playYear: string;
	/** The player's own list, as it was last time. */
	keptList: PlayerList | null;
	/** Where it was left. `done`: that one was seen to the end, so it goes on after it. */
	continuing: (Place & { done: boolean }) | null;
};

export class EpisodeList {
	start = $state.raw<ShowStart | null>(null);
	continuing = $state.raw<ShowStart['continuing']>(null);
	/** The player's own list, when it numbers the show its own way. */
	playerList = $state.raw<PlayerList | null>(null);
	/** Every episode of the player's list, whichever list is shown. */
	playerEpisodes = $state.raw<PlayerList['episodes']>([]);
	/** That list is complete. */
	#whole = false;
	/** -1 until known (0 is Specials: "!season" left Specials unclickable, Doraemon 2026-12-06). */
	season = $state(-1);
	/** One was clicked: the player's own list, arriving after, leaves it on that one. */
	#picked = false;
	episodes = $state<SeasonEpisode[]>([]);
	loading = $state(false);
	/** The show's films (owner, 2026-12-06: "all the movies / ovas for an anime to be in the anime's specials tab"). */
	allFilms = $state<Film[]>([]);
	anime = $state(false);
	/** Filler and recaps in the open season, by episode. */
	marks = $state.raw<Map<number, 'filler' | 'recap'>>(new Map());

	show = $derived(this.start?.show ?? null);
	/** The show's number, for a play link. */
	tmdb = $derived(this.show ? `tv:${this.show.showId}` : undefined);
	/** What its episodes play under. */
	title = $derived(this.playerList?.title ?? this.start?.playTitle ?? '');
	/** The films that aren't among the player's specials already. */
	films = $derived(filmsBeside(this.allFilms, this.playerEpisodes.filter((e) => e.season === 0)));
	/**
	 * TMDB's Specials (OVAs, extras) when the player's own list has none of them: still a tab, and
	 * marked Not available once that list is complete. The tab used to go as soon as the list
	 * arrived, a second after the page opened (Genshiken's OVAs, 2026-12-12). Not beside the show's films:
	 * Re:ZERO's two would be followed by 93 shorts nobody has.
	 */
	#tmdbSpecials = $derived(
		this.playerList && !this.playerList.seasons.some((s) => s.number === 0) && (this.playerList.retryIn || !this.films.length) ? this.show?.seasons.find((s) => s.number === 0) : undefined
	);
	#noSpecials = $derived(Boolean(this.#tmdbSpecials && !this.playerList?.retryIn));
	/** The seasons that have episodes, as the player numbers them. */
	listed: Season[] = $derived(this.playerList ? [...this.playerList.seasons, ...(this.#tmdbSpecials ? [this.#tmdbSpecials] : [])] : (this.show?.seasons ?? []));
	/** The tabs: a show with films but no specials of its own has a Specials tab too, for them. */
	seasons = $derived(this.films.length && !this.listed.some((s) => s.number === 0) ? [...this.listed, { number: 0, count: 0 }] : this.listed);

	/** Made as a page is drawn. `start` may change: another show, or the same one with where it goes on from now. */
	constructor(start: () => ShowStart | null) {
		const which = $derived.by(() => {
			const now = start();
			return now ? `${now.show.showId}|${now.playTitle}|${now.playYear}` : '';
		});
		$effect(() => {
			void which;
			return untrack(() => this.#open(start()));
		});
		$effect(() => {
			this.continuing = start()?.continuing ?? null;
		});
		$effect(() => this.#lookForFilms());
		$effect(() => this.#readSeason());
		$effect(() => this.#lookForFiller());
	}

	#open(start: ShowStart | null) {
		this.start = start;
		this.playerList = null;
		this.playerEpisodes = [];
		this.#whole = this.#picked = false;
		this.episodes = [];
		this.season = start?.show.season ?? -1;
		if (!start) return;
		const use = (list: PlayerList | null) => {
			if (!list?.seasons?.length) return;
			this.playerEpisodes = list.episodes;
			this.#whole = !list.retryIn;
			if (sameSeasons(list, start.show.seasons)) return;
			this.playerList = list;
			const has = (season: number) => list.seasons.some((s) => s.number === season);
			if (this.#picked && (this.season === 0 || has(this.season))) return;
			// The season being watched, as the player numbers it (Bleach's season 6 isn't on TMDB).
			// (-1, not 0, when nothing's being watched: 0 is Specials, which stay whatever the list has.)
			const watching = this.continuing?.season ?? -1;
			if (has(watching)) this.season = watching;
			else if (this.season !== 0 && !has(this.season)) this.season = list.seasons[0].number;
		};
		this.continuing = start.continuing;
		use(start.keptList);
		let gone = false;
		let tries = 0;
		let timer: ReturnType<typeof setTimeout>;
		const ask = async () => {
			const list: PlayerList | null = await fetch(`/api/tv/player-episodes?${new URLSearchParams({ title: start.playTitle, year: start.playYear, tmdb: String(start.show.showId) })}`)
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null);
			if (gone) return;
			if (list?.retryIn && ++tries <= 4) timer = setTimeout(ask, Math.min(60, Math.max(5, list.retryIn)) * 1000);
			use(list);
		};
		timer = setTimeout(ask, 1000);
		return () => {
			gone = true;
			clearTimeout(timer);
		};
	}

	#lookForFilms() {
		const id = this.show?.showId;
		this.allFilms = [];
		this.anime = false;
		if (!id) return;
		let stale = false;
		fetch(`/api/tv/films?show=${id}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((found: { anime: boolean; films: Film[] } | null) => {
				if (!stale && found) ({ films: this.allFilms, anime: this.anime } = found);
			})
			.catch(() => {});
		return () => (stale = true);
	}

	/** A season's episodes: the player's own where it has a list of its own, TMDB's otherwise. */
	seasonOf = (number: number): Promise<SeasonEpisode[]> =>
		this.playerList && !(number === 0 && this.#tmdbSpecials) ? playerSeason(this.playerList, number, this.show) : tmdbSeason(this.show!.showId, number, this.start!.playTitle);

	#readSeason() {
		const wanted = this.season;
		const missing = wanted === 0 && this.#noSpecials;
		if (!this.show || wanted < 0) return;
		// (Specials made only for the films: no episodes to ask for.)
		if (wanted === 0 && !this.listed.some((s) => s.number === 0)) {
			this.episodes = [];
			this.loading = false;
			return;
		}
		let stale = false;
		this.loading = true;
		void this.seasonOf(wanted).then((eps) => {
			if (stale) return;
			this.episodes = missing ? eps.map((ep) => ({ ...ep, missing })) : eps;
			this.loading = false;
		});
		return () => (stale = true);
	}

	#lookForFiller() {
		const eps = this.episodes;
		const wanted = this.season;
		this.marks = new Map();
		if (!this.anime || wanted < 1 || !eps.length || this.loading) return;
		let stale = false;
		const { playTitle, playYear } = untrack(() => this.start!);
		const before = untrack(() => this.listed.filter((s) => s.number > 0 && s.number < wanted).reduce((sum, s) => sum + s.count, 0));
		fillerIn(playTitle, playYear, before, eps.map(({ episode, airDate }) => ({ episode, airDate })))
			.then((found) => {
				if (!stale) this.marks = found;
			})
			.catch(() => {});
		return () => (stale = true);
	}

	pick(season: number) {
		this.#picked = true;
		this.season = season;
	}

	/** Out from 06:00 UTC the day after its US air date (hasAired on the server): one airing tonight isn't offered yet. */
	aired = (ep: { airDate: string | null }) => !ep.airDate || Date.now() >= Date.parse(`${ep.airDate}T00:00:00Z`) + 30 * 60 * 60 * 1000;
	canPlay = (ep: SeasonEpisode) => this.aired(ep) && !ep.missing;
	/** One of TMDB's specials that no source has. */
	notThere = (special: SeasonEpisode) =>
		this.#noSpecials || Boolean(this.playerList && !this.playerList.retryIn && !this.#tmdbSpecials && !this.playerList.episodes.some((e) => e.season === 0 && e.episode === special.episode));

	/** This one of the open season and every episode before it, earlier seasons included (a special: the specials before it). */
	upTo(episode: number): Place[] {
		const season = this.season;
		const earlier = this.listed.filter((s) => s.number > 0 && s.number < season).flatMap(({ number, count }) =>
			this.playerList ? this.playerList.episodes.filter((e) => e.season === number) : Array.from({ length: count }, (_, i) => ({ season: number, episode: i + 1 }))
		);
		return [...earlier, ...this.episodes.filter((ep) => ep.episode <= episode).map((ep) => ({ season, episode: ep.episode }))].map(({ season, episode }) => ({ season, episode }));
	}

	/** The next one that can be played. */
	#after(at: Place): Place | null {
		if (this.playerEpisodes.length) return this.playerEpisodes.find((e) => e.available && e.season > 0 && isAfter(e, at)) ?? null;
		const inSeason = at.season === this.season ? this.episodes.filter((ep) => this.canPlay(ep)).map((ep) => ep.episode) : [];
		if (inSeason.includes(at.episode + 1)) return { season: at.season, episode: at.episode + 1 };
		const later = this.listed.find((s) => s.number > at.season);
		return later ? { season: later.number, episode: 1 } : null;
	}

	/**
	 * Ticks episodes on or off by hand, as the player's own list does: on the page straight away (`more`: others on it),
	 * put back when it can't be saved. `entry`: the show's number in the library, where "reached" moves on with it.
	 */
	async mark(places: Place[], watched: boolean, entry: number | null = null, more: SeasonEpisode[] = []): Promise<{ reached: Place | null } | null> {
		const among = (season: number) => (ep: SeasonEpisode) => places.some((one) => one.season === season && one.episode === ep.episode);
		const ticked = [...this.episodes.filter(among(this.season)), ...more.filter(among(0))];
		const before = ticked.map((ep) => ep.progress);
		for (const ep of ticked) ep.progress = watched ? 1 : 0;
		const last = watched ? places.filter((one) => one.season > 0).reduce<Place | null>((best, one) => (best && isAfter(best, one) ? best : one), null) : null;
		const next = last && this.#after(last);
		const year = this.start?.playYear;
		if (!(await save('/api/watch/progress', { title: this.title, type: 'tv', episodes: places, watched, next, tmdbId: this.show?.showId, year }, 'PATCH'))) {
			ticked.forEach((ep, i) => (ep.progress = before[i]));
			return null;
		}
		// Nothing after it can be played: caught up.
		if (last && !next && this.#whole) await save('/api/watch/caught-up', { title: this.title, year, ...last });
		const moved = last && entry && (await save<{ reached?: boolean }>('/api/entries', { id: entry, action: 'update_progress', further: true, ...last }, 'PATCH'))?.reached;
		return { reached: moved ? last : null };
	}

	/** The same for one of its films. */
	async markFilm(film: Film, watched: boolean) {
		const show = (seen: boolean) => (this.allFilms = this.allFilms.map((f) => (f.id === film.id ? { ...f, watched: seen } : f)));
		show(watched);
		const kept = await save('/api/watch/progress', { title: film.title, type: 'movie', watched, tmdbId: film.id, year: String(film.year ?? '') }, 'PATCH');
		if (!kept) show(!watched);
		return kept;
	}
}
