/**
 * Live TV as its pages have it, on the computer and the phones (/live) and on the TVs (/tv/live):
 * the schedule, asked for again while the page is open, the scores every minute, and what this
 * profile saved, watched lately and picked. A star shows at once, and goes back when it couldn't
 * be saved.
 */
import { onMount } from 'svelte';
import { countryByName } from './i18n/places';
import { translateLine } from './i18n/translate';
import { isOnNow, liveKept, sportLabel, type GameScore, type LiveChannel, type LiveGame, type LiveGuide, type Sport, type TeamArt } from './live';
import { sendProblemReport } from './problemReport';
import { save } from './save.svelte';
import { hasEveryWord } from './searchKey';

type Channel = { id: number; name: string };

const MINUTE = 60_000;
/** The schedule wasn't complete: asked for again this soon, and this many times. */
const AGAIN_MS = 15_000;
const TRIES = 8;

/** Whether what was typed finds the game: by its teams, league, sport (in your language too) or channels. */
export const gameHas = (game: LiveGame, typed: string) => {
	const sport = sportLabel(game.sport);
	return hasEveryWord([game.title, game.league, sport, translateLine(sport), ...game.channels.map((c) => c.name)].join(' '), typed);
};

/** The same for a channel: by its name or its country. */
export const channelHas = ({ name, country = '' }: { name: string; country?: string }, typed: string) =>
	hasEveryWord(`${name} ${country} ${countryByName(country)}`, typed);

/** Whether to list other countries' games too, on this device. */
const ALL_COUNTRIES = 'catalog:liveAllCountries';
function allCountriesKept(): boolean {
	try {
		return localStorage.getItem(ALL_COUNTRIES) === '1';
	} catch {
		return false;
	}
}

/** Made as a page opens, which then asks for the first schedule itself (`load`). */
export class LiveTv {
	/** At first what Live TV had last time in this window, if it was open before. */
	guide = $state.raw<LiveGuide | null>(liveKept.guide);
	/** It can't be had, and there's none from before. */
	failed = $state(false);
	now = $state(Date.now());
	/** Other countries' games too. (Off: only those shown in Where to watch's country.) */
	allCountries = $state(allCountriesKept());

	/** Only the sports this profile picked, so the page isn't every sport there is. Null: all of them. */
	picked = $derived(this.guide?.sports?.length ? new Set(this.guide.sports) : null);
	/** Favorite teams, by the names the games' pictures have. */
	favorites = $derived(new Set(this.guide?.teams.map((team) => team.name)));
	/** What each channel is showing now, from the schedule. */
	showing = $derived.by(() => {
		const games = new Map<number, LiveGame>();
		for (const game of this.guide?.games ?? []) if (isOnNow(game, this.now)) for (const { id } of game.channels) if (!games.has(id)) games.set(id, game);
		return games;
	});
	#channels = $derived(new Map(this.guide?.channels.map((channel) => [channel.id, channel] as const)));
	#savedGames = $derived(new Set(this.guide?.savedGames.map((game) => game.id)));
	#savedChannels = $derived(new Set(this.guide?.savedChannels.map((channel) => channel.id)));

	/** What was changed here since the schedule was asked for: newer than what it comes with. */
	#changed: Partial<LiveGuide> = {};
	#tries = 0;
	#again: ReturnType<typeof setTimeout> | undefined;
	#left = false;

	constructor() {
		onMount(() => {
			const timers = [
				setInterval(() => (this.now = Date.now()), MINUTE / 2),
				setInterval(() => void this.load(), 10 * MINUTE),
				setInterval(() => void (document.hidden || this.#scores()), MINUTE)
			];
			return () => {
				this.#left = true;
				clearTimeout(this.#again);
				timers.forEach(clearInterval);
			};
		});
	}

	async load() {
		clearTimeout(this.#again);
		this.#changed = {};
		const guide: LiveGuide | null = await fetch('/api/live/guide', { signal: AbortSignal.timeout(20_000) })
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);
		if (this.#left) return;
		if (guide) this.#show({ ...guide, ...this.#changed });
		this.failed = !this.guide;
		// (Asked every 15 s: four times is a minute without a schedule.)
		if (this.failed && this.#tries === 3 && navigator.onLine) sendProblemReport("Live TV: the schedule didn't come", { error: 'No answer for a minute' });
		// A site is still being asked, or there are no games at all, which is never the real schedule: not in ten minutes.
		if (guide?.games.length && !guide.more) this.#tries = 0;
		else if (this.#tries++ < TRIES) this.#again = setTimeout(() => void this.load(), AGAIN_MS);
	}

	/** (Kept for the next time Live TV opens in this window, too.) */
	#show(guide: LiveGuide) {
		liveKept.guide = this.guide = guide;
	}

	#change(part: Partial<LiveGuide>) {
		if (!this.guide) return;
		Object.assign(this.#changed, part);
		this.#show({ ...this.guide, ...part });
	}

	async #scores() {
		const answer: { scores: Record<string, GameScore> } | null = await fetch('/api/live/scores')
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);
		if (!answer || !this.guide || this.#left) return;
		const scored = (games: LiveGame[]) => games.map((game) => (answer.scores[game.id] ? { ...game, score: answer.scores[game.id] } : game));
		this.#show({ ...this.guide, games: scored(this.guide.games), savedGames: scored(this.guide.savedGames) });
	}

	/** Shown in the viewer's country, or other countries' games are wanted too. */
	isLocal = (game: LiveGame) => game.local !== false || this.allCountries;

	switchCountries = () => {
		this.allCountries = !this.allCountries;
		try {
			localStorage.setItem(ALL_COUNTRIES, this.allCountries ? '1' : '0');
		} catch {}
	};

	/** A saved or recent channel with its country, while it's still in the list. */
	listed = (channel: Channel): Channel & Partial<LiveChannel> => this.#channels.get(channel.id) ?? channel;

	isSaved = (game: LiveGame) => this.#savedGames.has(game.id);
	isSavedChannel = (channel: Channel) => this.#savedChannels.has(channel.id);

	/** Saved or taken off: `show` puts it on the page, or back when it didn't work. */
	async #keep(path: string, what: object, saved: boolean, show: (saved: boolean) => void) {
		show(saved);
		if (!(await save(path, { ...what, saved }))) show(!saved);
	}

	saveGame = (game: LiveGame) => {
		// (As it's in Saved: that one knows what it was saved under.)
		const kept = this.guide?.savedGames.find((one) => one.id === game.id);
		const what = kept ?? game;
		return this.#keep('/api/live/saved', { kind: 'game', game: what }, !kept, (saved) => {
			const others = (this.guide?.savedGames ?? []).filter((one) => one.id !== game.id);
			this.#change({ savedGames: saved ? [...others, what].sort((a, b) => a.start - b.start) : others });
		});
	};

	saveChannel = ({ id, name }: Channel) =>
		this.#keep('/api/live/saved', { kind: 'channel', id, name }, !this.#savedChannels.has(id), (saved) => {
			const others = (this.guide?.savedChannels ?? []).filter((one) => one.id !== id);
			this.#change({ savedChannels: saved ? [{ id, name }, ...others] : others });
		});

	/** A favorite team, or not any more. */
	toggleTeam = (team: TeamArt) =>
		this.#keep('/api/live/teams', { team }, !this.favorites.has(team.name), (saved) => {
			const others = (this.guide?.teams ?? []).filter((one) => one.name !== team.name);
			this.#change({ teams: saved ? [...others, team] : others });
		});

	/** Off Recently watched: a channel, a replay, or everything. False when it didn't work. */
	forget = async (what: { id: number } | { replay: string } | 'all'): Promise<boolean> => {
		if (!(await save('/api/live/watched', what === 'all' ? { remove: 'all' } : { remove: true, ...what }))) return false;
		const { recent = [], recentReplays = [] } = this.guide ?? {};
		if (what === 'all') this.#change({ recent: [], recentReplays: [] });
		else if ('id' in what) this.#change({ recent: recent.filter((channel) => channel.id !== what.id) });
		else this.#change({ recentReplays: recentReplays.filter((replay) => replay.id !== what.replay) });
		return true;
	};

	/** The sports to show (none: every sport). */
	pickSports = async (sports: Sport[]) => {
		const before = this.guide?.sports ?? null;
		this.#change({ sports });
		if (!(await save('/api/live/sports', { sports }))) this.#change({ sports: before });
	};
}
