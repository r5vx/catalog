type Copy = { source?: string; shareKey?: string; burnedIn?: boolean };
export const youtubeCopy = (f: Copy) => f.shareKey?.startsWith('channel:') === true || /^YouTube(?: ·|$)/.test(f.source ?? '');
/** Whether a copy may be kept as a file: YouTube, NFB and ARTE only allow watching theirs. */
export const mayDownload = (f: Copy) => !youtubeCopy(f) && !/^(?:nfb|arte):/.test(f.shareKey ?? '');
/** Legacy listings and resume records can still contain site-only keys. */
export function nativeCopy(file: Copy) {
	return !/^(?:anipm-beta|hydrahd-alfa|hydrahd-hydra1):/.test(file.shareKey ?? '');
}

export function ordinaryCopies<T extends Copy>(files: T[]) {
	const eligible = files.filter(nativeCopy);
	const other = eligible.filter(f => !youtubeCopy(f));
	return other.length ? other : eligible;
}

type EpisodeRow = {
	season: number;
	episode: number;
	specialKey?: string;
	available?: boolean;
	files: (Copy & { fid: number })[];
};

/** Add late arrivals without replacing the currently playing row. Specials
 * can move between lookups as other releases finish loading. */
export function mergeLateEpisodes<T extends EpisodeRow>(rows: T[], fresh: T[], pending: string[]) {
	const bySlot = new Map(rows.map(row => [`${row.season}-${row.episode}`, row]));
	const byRelease = new Map(rows.filter(row => row.specialKey).map(row => [row.specialKey, row]));
	let lastSpecial = Math.max(0, ...rows.filter(row => !row.season).map(row => row.episode));
	for (const row of fresh) {
		const key = `${row.season}-${row.episode}`;
		const existing = row.specialKey ? byRelease.get(row.specialKey) : bySlot.get(key);
		const files = row.files.filter(file => {
			const source = file.shareKey?.startsWith('channel:') ? 'YouTube' : file.source;
			// "Other sources": a provisional list (Showbox's own folder) waiting for every other source.
			return nativeCopy(file) && source && (pending.includes('Other sources') || pending.includes(source))
				&& !existing?.files.some(f => f.fid === file.fid && f.shareKey === file.shareKey);
		});
		if (!files.length) continue;
		if (existing) {
			existing.files = [...existing.files, ...files];
			existing.available = true;
			continue;
		}
		const episode = row.specialKey && bySlot.has(key) ? lastSpecial + 1 : row.episode;
		if (!row.season) lastSpecial = Math.max(lastSpecial, episode);
		const added = { ...row, episode, available: true, files };
		rows.push(added);
		bySlot.set(`${row.season}-${episode}`, added);
		if (row.specialKey) byRelease.set(row.specialKey, added);
	}
	rows.sort((a, b) => (a.season || 1000) - (b.season || 1000) || a.episode - b.episode);
	return [...new Set(rows.map(row => row.season))];
}

export const DISCOVERY_WAIT = 12_000;

/** The episode list keeps TMDB coordinates even when Watch renumbers the season. */
export function episodeChecks(candidate: string | undefined, files: Copy[]) {
	const slot = /^vidfast:(tv:[1-9]\d*:\d+:[1-9]\d*)$/.exec(candidate ?? '')?.[1];
	if (!slot) return [];
	return [
		{ source: 'Vidfast', shareKey: `vidfast:${slot}`, fid: -8, wait: DISCOVERY_WAIT },
		{ source: 'Rive', shareKey: `rive:${slot}`, fid: -12, wait: 24_000 },
		{ source: 'HydraHD', shareKey: `hydrahd:${slot}`, fid: -20, wait: 20_000 }
	].filter(check => !files.some(file => file.source === check.source));
}

export function matchesEpisodeCheck(check: { source: string; shareKey: string }, file: Copy) {
	if (check.source !== file.source) return false;
	return file.shareKey === check.shareKey;
}

/** Only Movy/7Movies listings nobody has played yet: Movy often takes 10–20 s to answer, so 12 s gave up on shows that live only there. */
export const UNCONFIRMED_WAIT = 30_000;

export function episodeFailure(ep: { season: number; episode: number }, tried: string[], timedOut: boolean, canOpenYouTube: boolean) {
	const slot = `S${ep.season}E${ep.episode}`;
	const reason = timedOut ? `No source answered in time for ${slot}.` : `${slot} can't be played right now.`;
	const attempts = tried.length ? ` Tried: ${tried.join(', ')}.` : ' No source has it for this device.';
	const action = canOpenYouTube ? ' Open it in YouTube, under Sources.' : timedOut ? ' Pick the episode again to retry.' : '';
	return reason + attempts + action;
}

/** Unverified episode listings are leads, not a reason to wait a full provider timeout. */
export function automaticEpisodeBudget<T extends Copy>(files: T[], confirmed: (f: T) => boolean) {
	const ordinary = files.filter(f => nativeCopy(f) && !youtubeCopy(f));
	if (!ordinary.length || !ordinary.every(f => (f.source === 'Movy' || f.source === '7Movies') && !confirmed(f))) return {};
	return { grace: 1_000, ...(files.some(youtubeCopy) ? {} : { limit: UNCONFIRMED_WAIT }) };
}

type Link = { url: string; debug?: string };
type Options<T> = {
	ask: (f: T) => Promise<Link>; key: (f: T) => string; current: () => boolean;
	onlyPicked?: boolean; late?: Promise<T | null> | Promise<T | null>[]; grace: number; limit: number; burnedWait: number;
};

/** Explicit menu picks bypass this race. An exact episode probe may join while its first file is loading. */
export async function resolveCopies<T extends Copy>(picked: T, others: T[], opt: Options<T>) {
	const asked = new Map<string, Promise<Link & { file: T }>>();
	const tried = new Set<string>();
	const timers = new Set<ReturnType<typeof setTimeout>>();
	let done = false, debug: string | undefined;
	const wait = (ms: number) => new Promise<null>(r => { timers.add(setTimeout(() => r(null), ms)); });
	const ask = (file: T) => {
		if (done || !opt.current() || !nativeCopy(file)) return Promise.reject(new Error('superseded'));
		const id = opt.key(file);
		let link = asked.get(id);
		if (!link) {
			tried.add(file.source || 'Showbox');
			link = opt.ask(file).then(answer => {
				if (!answer.url) { debug = answer.debug ?? debug; throw new Error('no link'); }
				return { ...answer, file };
			});
			asked.set(id, link);
		}
		return link;
	};
	try {
		if (opt.onlyPicked) {
			const selected = await Promise.race([ask(picked).catch(() => null), wait(opt.limit)]);
			return { ...(selected ?? { file: picked, url: '', debug }), tried: [...tried] };
		}
		const all = [picked, ...others].filter(nativeCopy);
		const slow = (f: T) => (f.source === 'Nyaa' || f.source === 'AllAnime') && f.source !== picked.source;
		const normal = all.filter(f => !youtubeCopy(f) && !slow(f));
		const last = [...all.filter(f => !youtubeCopy(f) && slow(f)), ...all.filter(youtubeCopy)];
		const probes = Array.isArray(opt.late) ? opt.late : opt.late ? [opt.late] : [];
		// (A YouTube copy picked by hand goes first too, like any other picked copy, when no extra copy is still being discovered.)
		const first = normal.includes(picked) || (youtubeCopy(picked) && !probes.length) ? ask(picked) : null;
		// Try the copy the player chose before asking the others. Firing one link lookup per source
		// at once starved the chosen copy's first playlist fetch: HiAnime took 16 s to answer its
		// master playlist while all these ran, so the start sat at 0 bytes (Jyu-Oh-Sei E1/E2,
		// reports 260/261, 2026-12-16). Only after it fails or the grace runs out do they get asked.
		if (first) {
			const chosen = await Promise.race([first.then((link) => link, () => null), wait(opt.grace)]);
			if (chosen) return { ...chosen, tried: [...tried] };
		}
		// Here the chosen copy failed or has had its whole grace: ask the others now and take
		// whichever link comes first, without a second grace wait.
		const attempt = async (f: T) => {
			const found = await ask(f);
			if (f !== picked && f.burnedIn && !picked.burnedIn && !done) await wait(opt.burnedWait);
			return found;
		};
		const listed = Promise.any(normal.map(attempt));
		const group = [listed];
		for (const probe of probes) {
			group.push(probe.then(f => {
				if (!f || !nativeCopy(f)) throw new Error('no additional primary copy');
				return attempt(f);
			}));
		}
		const deadline = Date.now() + opt.limit;
		const primary = Promise.any(group);
		const waiting = [primary.catch(() => null), wait(last.length ? Math.min(opt.limit / 2, opt.grace || 1) : opt.limit)];
		if (probes.length && last.length && youtubeCopy(last[0])) {
			// Once all listed alternatives miss, discovery gets a short head start, not a second full timeout.
			// A usable copy discovered during YouTube startup can still win the race below.
			waiting.push(listed.catch(() => wait(Math.min(350, opt.grace))));
		}
		const firstResult = await Promise.race(waiting);
		if (firstResult) return { ...firstResult, tried: [...tried] };
		const pending = [primary];
		for (const [i, file] of last.entries()) {
			if (!opt.current()) break;
			const remaining = deadline - Date.now();
			if (remaining <= 0) break;
			const next = ask(file);
			pending.push(next);
			// Reserve time for every remaining fallback. Earlier links can still win.
			const winner = Promise.any(pending).catch(() => null);
			const slice = wait(Math.ceil(remaining / (last.length - i)));
			const result = await Promise.race(i + 1 === last.length ? [winner, slice] : [winner, next.catch(() => null), slice]);
			if (result) return { ...result, tried: [...tried] };
		}
		return { file: picked, url: '', debug, tried: [...tried], timedOut: Date.now() >= deadline };
	} finally {
		done = true;
		for (const timer of timers) clearTimeout(timer);
	}
}
