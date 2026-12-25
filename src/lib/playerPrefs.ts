import { isTv } from './tv';
import { ANIME_AUDIO, PREFERRED_QUALITY } from './watch';

/**
 * What the player starts with on this device, kept in its browser. Settings → Playback shows and changes these, and the
 * player reads them and changes them from its own menus. Both go through here: until 2026-12-23 the page said auto-play
 * was on where the player had it off, and saving anything else there turned it on.
 */
function kept(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function keep(key: string, value: string | boolean) {
	try {
		localStorage.setItem(key, value === true ? '1' : value === false ? '0' : value);
	} catch {}
}

const isOn = (key: string, unset: boolean) => (kept(key) ?? (unset ? '1' : '0')) === '1';

/** Kept by a TV for itself, and on there until turned off: nobody wants to reach for the remote every intro. */
const own = (name: string) => `catalog-${isTv() ? 'tv-' : ''}${name}`;

export const playerPrefs = {
	/** The language of an anime no language was picked for: the one last picked for another. */
	get animeAudio(): 'Japanese' | 'English' {
		return kept(ANIME_AUDIO) === 'English' ? 'English' : 'Japanese';
	},
	set animeAudio(language) {
		keep(ANIME_AUDIO, language);
	},
	/** "4K", "1080p", "720p" or "480p". */
	get quality(): string {
		return kept('catalog:defaultQuality') || PREFERRED_QUALITY;
	},
	set quality(quality) {
		keep('catalog:defaultQuality', quality);
	},
	/** What starts with subtitles: "auto" is anime in Japanese and shows they were turned on for. */
	get captions(): 'auto' | 'on' | 'off' {
		const picked = kept('catalog:defaultCaptions');
		return picked === 'on' || picked === 'off' ? picked : 'auto';
	},
	set captions(picked) {
		keep('catalog:defaultCaptions', picked);
	},
	/** The whole picture, or filling the screen, which cuts its edges off. */
	get fit(): 'contain' | 'cover' {
		return kept('catalog:videoFit') === 'cover' ? 'cover' : 'contain';
	},
	set fit(fit) {
		keep('catalog:videoFit', fit);
	},
	/** The next episode starts by itself. */
	get autoplay(): boolean {
		return isOn(own('autoplay'), isTv());
	},
	set autoplay(on) {
		keep(own('autoplay'), on);
	},
	/** Intros and credits are skipped by themselves. */
	get autoSkip(): boolean {
		return isOn(own('autoskip'), isTv());
	},
	set autoSkip(on) {
		keep(own('autoskip'), on);
	},
	/** Subtitles are moved to match the voices. (A new name on 2026-11-07, to have it on for everyone again.) */
	get autoTiming(): boolean {
		return isOn('catalog:subAutoSync2', true);
	},
	set autoTiming(on) {
		keep('catalog:subAutoSync2', on);
	},
	/** The library follows what's watched. A TV has no switch for it. */
	get autosync(): boolean {
		return isTv() || isOn('catalog-autosync', true);
	},
	set autosync(on) {
		keep('catalog-autosync', on);
	}
};
