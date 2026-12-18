<script lang="ts">
	import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import TitleShelf from '$lib/TitleShelf.svelte';
	import ListCard from '$lib/ListCard.svelte';
	import type { ListCardInfo } from '$lib/lists';
	import { wording } from '$lib/altText';
	import { openChat } from '$lib/chat.svelte';
	import { together, joinRoom } from '$lib/watchTogether.svelte';
	import { watchHref, monthYear } from '$lib/friendLinks';
	import StyledName from '$lib/StyledName.svelte';
	import ProfileSongPlayer from '$lib/ProfileSongPlayer.svelte';
	import { coverFor } from '$lib/songCover';
	import { letterColor } from '$lib/avatarColor';
	import { BANNER_SIZES, FONTS, GRADIENTS, NO_STYLE, SHIMMER_SPEED_MAX, SHIMMER_SPEED_MIN, SONG_MAX_SECONDS, SONG_PLAYER_SIZES, SONG_PLAYER_STYLES, PANEL_STYLES, PANEL_SHAPES, PAGE_BG_DIM_MOST, PAGE_BG_BLUR_MOST, loadFont, songStart, nameStyleToSave, readNameStyle, type NameStyle, type SongPlayerPos, type SongPlayerSize, type SongPlayerStyle } from '$lib/nameStyle';
	import PictureCropDialog from '$lib/PictureCropDialog.svelte';
	import PictureAdjust from '$lib/PictureAdjust.svelte';
	import { profileBackdrop } from '$lib/profileBackdrop.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { DEFAULT_FIT, fitStyle, squarePicture, type Fit } from '$lib/pictureFit';
	import { lookPreview } from '$lib/lookPreview.svelte';
	import { friendBackground, friendLogo } from '$lib/lookPictures';
	import { onDestroy, untrack } from 'svelte';
	import { tellMySong } from '$lib/mySong';
	import type { Titled } from './+page.server';
	import { monthNames } from '$lib/profileStats';
	import { watchTypeOf } from '$lib/watchType';

	/**
	 * Someone's profile (owner, 2026-11-15: "view profile ... show when the user joined catalog and
	 * maybe show their highest rated stuff"): their picture and name, when they joined, a line or two
	 * they wrote, their favorites, their best rated, what they watched lately, their friends, and
	 * the way to their whole library. Your own has Edit profile.
	 */
	let { data } = $props();
	// A profile seen before opens with what was kept; the fresh answer takes its place when it comes.
	let freshened = $state<{ from: unknown; profile: typeof data.profile } | null>(null);
	$effect(() => {
		const waiting = data.fresh;
		if (!waiting) return;
		waiting.then((profile) => {
			if (profile && data.fresh === waiting) freshened = { from: waiting, profile };
		});
	});
	const person = $derived(freshened && freshened.from === data.fresh ? freshened.profile : data.profile);
	const t = (text: string) => wording(page.data.altMode, text);
	/** A tile's share of everything watched, for its bar (0–100). */
	const shareOf = (n: number) => (person.counts.total > 0 ? Math.round((Math.min(n, person.counts.total) / person.counts.total) * 100) : 0);
	const stats = $derived(person.stats ?? null);
	const statMonths = $derived(stats ? monthNames(stats.end) : []);
	const statMost = $derived(stats ? Math.max(1, ...stats.months) : 1);

	type Known = { id: string; name: string; avatar: number; me?: boolean; friend?: boolean; requested?: boolean; asked?: boolean };
	let theirFriends = $state<Known[] | null>(null);
	let note = $state('');

	$effect(() => {
		const id = person.id;
		theirFriends = null;
		if (person.me) return;
		fetch(`/api/online/c/friends/${id}/friends`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => id === person.id && (theirFriends = answer?.friends ?? []))
			.catch(() => (theirFriends = []));
	});

	/** The lists they made public (your own: the ones friends see here). */
	let lists = $state<ListCardInfo[]>([]);
	let allLists = $state(false);
	const LISTS_AT_FIRST = 6;
	$effect(() => {
		const id = person.id;
		lists = [];
		allLists = false;
		fetch(`/api/online/c/people/${id}/lists`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => id === person.id && (lists = answer?.lists ?? []))
			.catch(() => {});
	});

	async function ask(other: Known) {
		const answer = await fetch('/api/online/c/friends/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: other.id }) })
			.then((r) => r.json())
			.catch(() => null);
		if (theirFriends) theirFriends = theirFriends.map((one) => (one.id === other.id ? { ...one, requested: !answer?.friends, friend: Boolean(answer?.friends) } : one));
	}

	async function watchAlong() {
		const w = person.watching;
		if (!w) return;
		if (w.room && together.code !== w.room) await joinRoom(w.room, person.name);
		await goto(watchHref(w));
	}

	/*
	 * Highest rated, all of it or just films, shows or anime. Your own comes with the page; a
	 * friend's is asked for the first time a chip is pressed (./top), then kept.
	 */
	type TopKind = '' | 'movie' | 'tv' | 'anime';
	let topKind = $state<TopKind>('');
	let topAsked = $state<Record<string, Titled[]>>({});
	let topLoading = $state(false);
	/** A friend's longer lists, asked for on Show more (yours come long with the page). */
	let topFull = $state<Record<string, Titled[]>>({});
	$effect(() => {
		void person.id;
		topKind = '';
		topAsked = {};
		topFull = {};
	});
	const topShown = $derived(
		topFull[topKind || 'all'] ?? (topKind === '' ? person.top : (person.topKinds?.[topKind] ?? topAsked[topKind] ?? null))
	);
	const topCanAsk = $derived(!person.topKinds && !topFull[topKind || 'all'] && (topShown?.length ?? 0) >= 12);
	async function moreTop() {
		const kind = topKind || 'all';
		const answer = await fetch(`/friends/${person.id}/top?kind=${kind}&count=60`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		topFull = { ...topFull, [kind]: answer?.items?.length ? answer.items : (topShown ?? []) };
	}
	async function pickTop(kind: TopKind) {
		topKind = kind;
		if (!kind || person.topKinds || topAsked[kind]) return;
		topLoading = true;
		const answer = await fetch(`/friends/${person.id}/top?kind=${kind}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		topAsked = { ...topAsked, [kind]: answer?.items ?? [] };
		topLoading = false;
	}
	const TOP_KINDS: { kind: TopKind; label: string }[] = [
		{ kind: '', label: 'All' },
		{ kind: 'movie', label: 'Films' },
		{ kind: 'tv', label: 'Shows' },
		{ kind: 'anime', label: 'Anime' }
	];

	const added = (title: string, ok: boolean) => (note = ok ? `${title}: ${t('added to Want to watch')}` : t("Couldn't add it"));
	const label = (w: { title: string; type: string; season: number; episode: number }) => (w.type === 'tv' && w.season ? `${w.title} S${w.season}E${w.episode}` : w.title);
	/* ---------------------------------------------------------- editing your own */

	let editing = $state(false);
	let bio = $state('');
	let pickedColor = $state('');
	let favorites = $state<Titled[]>([]);
	let search = $state('');
	let found = $state<Titled[]>([]);
	let saving = $state(false);
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	/** A banner picked and not saved yet (a data: address), or the saved one taken away. */
	let newBanner = $state<string | null>(null);
	let bannerRemoved = $state(false);
	let bannerNote = $state('');
	let bannerBox = $state<HTMLInputElement | null>(null);
	/** Edit profile → Background: a new picture behind the page (a copy for the meeting point, and the file here). */
	let newPageBg = $state<string | null>(null);
	let newPageBgLocal = $state<string | null>(null);
	let pageBgRemoved = $state(false);
	let pageBgNote = $state('');
	let pageBgBusy = $state(false);
	let pageBgBox = $state<HTMLInputElement | null>(null);
	let nameDraft = $state<NameStyle>({ ...NO_STYLE });
	let bannerFitDraft = $state<Fit>({ ...DEFAULT_FIT });
	let songQuery = $state('');
	let songResults = $state<Array<{ title: string; artist: string; youtubeId?: string; previewUrl?: string; length?: string; art?: string }>>([]);
	let songSearching = $state(false);
	let songPreviewAudio: HTMLAudioElement | null = null;
	let songPreviewKey = $state('');
	let songPreviewLoading = $state('');
	let profileAudio: HTMLAudioElement | null = null;
	let songPlaying = $state(false);
	let songVolume = $state(typeof window === 'undefined' ? 30 : Math.max(0, Math.min(100, Number(localStorage.getItem('catalog:profile-music-vol') ?? 30) || 30)));
	/**
	 * How loud the slider plays: on a curve (half way is a quarter as loud), as ears hear it. Straight,
	 * the lower half was still "really loud" (owner, 2026-12-10). 0–1 for <audio>, 1–100 for the
	 * hidden YouTube player (0 only when the slider is at 0).
	 */
	const songGain = () => (songVolume / 100) ** 2;
	const songGain100 = () => (songVolume > 0 ? Math.max(1, Math.round(songGain() * 100)) : 0);
	let moreMenuOpen = $state(false);
	let localExtrasVersion = $state(0);

	function readLocalExtras(id: string): Partial<NameStyle> {
		if (typeof window === 'undefined') return {};
		try {
			const raw = localStorage.getItem(`catalog:profile-extras:${id}`);
			return raw ? (JSON.parse(raw) as Partial<NameStyle>) : {};
		} catch {
			return {};
		}
	}

	function saveLocalExtras(id: string, style: NameStyle) {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(`catalog:profile-extras:${id}`, JSON.stringify({
				bannerDim: style.bannerDim,
				bannerFit: style.bannerFit,
				profileSong: style.profileSong,
				appLook: style.appLook,
				bannerFlat: style.bannerFlat,
				bannerFill: style.bannerFill,
				panel: style.panel,
				pageBg: style.pageBg
			}));
			localExtrasVersion++;
		} catch {}
	}

	function audioSrcFor(song: { youtubeId?: string; previewUrl?: string } | undefined): string {
		if (!song) return '';
		if (song.youtubeId) return `/api/profile-song/cache/${encodeURIComponent(song.youtubeId)}`;
		return song.previewUrl ?? '';
	}

	type DesktopSongStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'paused';
	let songStatus = $state<DesktopSongStatus>('idle');
	let songPollTimer: ReturnType<typeof setInterval> | null = null;
	let songCached = $state(false);
	let songProgress = $state(0);
	let liveBars = $state<number[] | null>(null);
	let audioCtx: AudioContext | null = null;
	let analyserNode: AnalyserNode | null = null;
	let analyserRaf = 0;

	function stopAnalyser() {
		if (analyserRaf) { cancelAnimationFrame(analyserRaf); analyserRaf = 0; }
		liveBars = null;
	}

	/*
	 * The bars follow the song's own sound while the kept file plays. An <audio> can be wired to the
	 * sound meter only once: until 2026-12-10 the second wiring (play() and 'playing' both asked)
	 * threw, which left the made-up bounce on instead (owner: "just random"). Kept per element now.
	 */
	const meters = new WeakMap<HTMLAudioElement, AnalyserNode>();
	function meterFor(el: HTMLAudioElement): AnalyserNode | null {
		const kept = meters.get(el);
		if (kept) return kept;
		const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
		if (!Ctx) return null;
		if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctx();
		const src = audioCtx.createMediaElementSource(el);
		const analyser = audioCtx.createAnalyser();
		analyser.fftSize = 2048;
		analyser.smoothingTimeConstant = 0.5;
		src.connect(analyser);
		analyser.connect(audioCtx.destination);
		meters.set(el, analyser);
		return analyser;
	}

	function attachAnalyser(el: HTMLAudioElement) {
		if (analyserRaf && analyserNode === meters.get(el)) return;
		stopAnalyser();
		try {
			const analyser = meterFor(el);
			if (!analyser || !audioCtx) return;
			if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
			analyserNode = analyser;
			const bins = new Uint8Array(analyser.frequencyBinCount);
			const hzPerBin = audioCtx.sampleRate / analyser.fftSize;
			// 16 bands from 40 Hz to 10 kHz, spaced as ears hear them; drawn from the middle out, the bass
			// in the middle, mirrored, so a beat swells the whole wave.
			const BANDS = 16;
			const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.max(1, Math.round((40 * (10_000 / 40) ** (i / BANDS)) / hzPerBin)));
			const level = new Float32Array(BANDS);
			const peak = new Float32Array(BANDS).fill(0.35);
			const tick = () => {
				if (!profileAudio || profileAudio !== el || el.paused) {
					analyserRaf = 0;
					liveBars = null;
					return;
				}
				if (el.duration && Number.isFinite(el.duration)) {
					songProgress = Math.min(100, Math.max(0, (el.currentTime / el.duration) * 100));
				}
				analyser.getByteFrequencyData(bins);
				for (let b = 0; b < BANDS; b++) {
					let sum = 0;
					let n = 0;
					for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) {
						sum += bins[k] ?? 0;
						n++;
					}
					const raw = sum / n / 255;
					// Each band against its own recent loudest, so quiet highs move as much as the bass.
					peak[b] = Math.max(raw, peak[b] * 0.996, 0.12);
					const v = Math.min(1, raw / peak[b]) ** 1.6;
					level[b] += (v - level[b]) * (v > level[b] ? 0.7 : 0.25);
				}
				const out = new Array<number>(32);
				for (let i = 0; i < 16; i++) {
					const v = Math.round(10 + level[i] * 90);
					out[15 - i] = v;
					out[16 + i] = v;
				}
				liveBars = out;
				analyserRaf = requestAnimationFrame(tick);
			};
			analyserRaf = requestAnimationFrame(tick);
		} catch {}
	}

	function stopSongPoll() {
		if (songPollTimer) {
			clearInterval(songPollTimer);
			songPollTimer = null;
		}
	}

	function startSongPoll(expectedVideoId: string) {
		stopSongPoll();
		songPollTimer = setInterval(async () => {
			try {
				const r = await fetch(`/api/profile-song/control?videoId=${encodeURIComponent(expectedVideoId)}`);
				const j = await r.json().catch(() => null);
				if (!j || !j.desktop) return;
				if (j.cached) songCached = true;
				if (j.videoId && j.videoId !== expectedVideoId) return;
				if (j.status === 'playing') {
					songStatus = 'playing';
					songPlaying = true;
					if (j.length > 0) songProgress = Math.min(100, Math.max(0, (j.at / j.length) * 100));
				} else if (j.status === 'loading') {
					if (songPlaying) songStatus = 'loading';
				} else if (j.status === 'paused' || j.status === 'idle') {
					songStatus = j.status;
					songPlaying = false;
					stopSongPoll();
				}
			} catch {}
		}, 280);
	}

	function controlDesktopMusic(body: { action: 'preload' | 'cache' | 'play' | 'pause' | 'stop' | 'restart' | 'volume' | 'delete' | 'seek'; videoId?: string; volume?: number; start?: number; at?: number }, keepalive = false) {
		return fetch('/api/profile-song/control', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			keepalive
		})
			.then((r) => r.json().catch(() => null))
			.catch(() => null);
	}

	function deleteCachedSong(videoId?: string) {
		if (!videoId) return;
		void fetch(`/api/profile-song/cache/${encodeURIComponent(videoId)}`, { method: 'DELETE' }).catch(() => {});
		void controlDesktopMusic({ action: 'delete', videoId });
	}

	/** Where the song playing now starts (its owner can pick a part of the video). */
	let songStartAt = 0;
	/** Plays from `start` seconds, and goes back there at the end instead of to 0:00. */
	function startFrom(a: HTMLAudioElement, start: number) {
		if (start <= 0) return;
		a.loop = false;
		a.addEventListener('loadedmetadata', () => {
			if (a.duration && start < a.duration - 1) a.currentTime = start;
		}, { once: true });
		a.addEventListener('ended', () => {
			a.currentTime = start;
			void a.play().catch(() => {});
		});
	}

	async function playLocalCachedAudio(videoId: string, start = 0): Promise<boolean> {
		songStartAt = start;
		// Ensure hidden Electron player is stopped so it never doubles audio.
		void controlDesktopMusic({ action: 'stop' });
		stopSongPoll();
		if (profileAudio) {
			profileAudio.pause();
			profileAudio.src = '';
			profileAudio = null;
		}
		songPlaying = true;
		songStatus = 'loading';
		const a = new Audio(`/api/profile-song/cache/${encodeURIComponent(videoId)}`);
		a.loop = true;
		startFrom(a, start);
		a.muted = songVolume <= 0;
		a.volume = songGain();
		a.onplaying = () => {
			songCached = true;
			songPlaying = true;
			songStatus = 'playing';
			attachAnalyser(a);
		};
		a.onpause = () => {
			stopAnalyser();
		};
		profileAudio = a;
		try {
			await a.play();
			songCached = true;
			songPlaying = true;
			songStatus = 'playing';
			attachAnalyser(a);
			return true;
		} catch {
			if (profileAudio === a) {
				profileAudio.src = '';
				profileAudio = null;
			}
			songPlaying = false;
			songStatus = 'idle';
			return false;
		}
	}

	function restartProfileSong() {
		if (profileAudio) {
			try { profileAudio.currentTime = songStartAt; } catch {}
			if (profileAudio.paused) void profileAudio.play().catch(() => {});
			return;
		}
		void controlDesktopMusic({ action: 'restart', start: songStartAt });
	}

	/** Dragged along the progress bar: the kept file moves at once, the hidden YouTube page is told. */
	function seekProfileSong(fraction: number) {
		if (profileAudio && profileAudio.duration && Number.isFinite(profileAudio.duration)) {
			try { profileAudio.currentTime = fraction * profileAudio.duration; } catch {}
			songProgress = fraction * 100;
			return;
		}
		if (!songPlaying) return;
		songProgress = fraction * 100;
		void controlDesktopMusic({ action: 'seek', at: fraction });
	}

	function setSongVolume(val: number) {
		songVolume = Math.max(0, Math.min(100, Math.round(val)));
		try { localStorage.setItem('catalog:profile-music-vol', String(songVolume)); } catch {}
		if (profileAudio) {
			profileAudio.muted = songVolume <= 0;
			profileAudio.volume = songGain();
		}
		if (songPreviewAudio) {
			songPreviewAudio.muted = songVolume <= 0;
			songPreviewAudio.volume = songGain();
		}
		if ((songPlaying && !profileAudio) || songPreviewKey) void controlDesktopMusic({ action: 'volume', volume: songGain100() });
	}

	function stopProfileAudio() {
		stopSongPoll();
		stopAnalyser();
		songProgress = 0;
		if (profileAudio) {
			profileAudio.pause();
			profileAudio.src = '';
			profileAudio = null;
		}
		songPlaying = false;
		songStatus = 'idle';
		// Always tell the hidden desktop player to stop unconditionally so leaving a profile never leaks sound.
		void controlDesktopMusic({ action: 'stop' }, true);
	}
	function stopSongPreview() {
		if (songPreviewAudio) {
			songPreviewAudio.pause();
			songPreviewAudio.src = '';
			songPreviewAudio = null;
		}
		if (songPreviewKey) void controlDesktopMusic({ action: 'stop' }, true);
		songPreviewKey = '';
		songPreviewLoading = '';
	}
	beforeNavigate(() => {
		stopProfileAudio();
		stopSongPreview();
	});
	onDestroy(() => {
		// (Also runs after the server draws the page, where there's nothing to stop.)
		if (typeof window === 'undefined') return;
		stopProfileAudio();
		stopSongPreview();
	});

	/** 75 → "1:15". */
	function clock(seconds: number): string {
		const m = Math.floor(seconds / 60);
		const sec = Math.floor(seconds % 60);
		return `${m}:${String(sec).padStart(2, '0')}`;
	}
	/** "1:15" (or "1:02:33", or "75") → seconds; null when it isn't a time. */
	function clockSeconds(text: string): number | null {
		const parts = text.trim().split(':').map((p) => Number(p));
		if (!text.trim() || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
		return parts.reduce((total, n) => total * 60 + n, 0);
	}
	function setSongStart(text: string) {
		if (!nameDraft.profileSong) return;
		const { start: _old, ...rest } = nameDraft.profileSong;
		nameDraft = { ...nameDraft, profileSong: { ...rest, ...songStart(clockSeconds(text) ?? 0) } };
	}

	async function searchSongs() {
		const q = songQuery.trim();
		if (q.length < 2) { songResults = []; return; }
		songSearching = true;
		try {
			const r = await fetch(`/api/profile-song?q=${encodeURIComponent(q)}`);
			const j = await r.json().catch(() => null);
			songResults = Array.isArray(j?.songs) ? j.songs : [];
		} finally {
			songSearching = false;
		}
	}

	async function toggleSongPreview(song: { youtubeId?: string; previewUrl?: string; start?: number }) {
		const key = song.youtubeId ?? song.previewUrl ?? '';
		if (!key) return;
		if (songPreviewKey === key) { stopSongPreview(); return; }
		stopSongPreview();
		songPreviewKey = key;
		songPreviewLoading = key;
		const fastSrc = song.youtubeId ? `/api/profile-song/cache/${encodeURIComponent(song.youtubeId)}` : audioSrcFor(song);
		if (fastSrc) {
			const a = new Audio(fastSrc);
			if (song.start) a.addEventListener('loadedmetadata', () => { if (a.duration && (song.start ?? 0) < a.duration - 1) a.currentTime = song.start ?? 0; }, { once: true });
			a.muted = songVolume <= 0;
			a.volume = songGain();
			a.onplaying = () => { if (songPreviewLoading === key) songPreviewLoading = ''; };
			a.onended = () => { songPreviewKey = ''; songPreviewLoading = ''; };
			songPreviewAudio = a;
			try {
				await a.play();
				if (songPreviewLoading === key) songPreviewLoading = '';
				return;
			} catch {
				if (songPreviewAudio === a) { songPreviewAudio.src = ''; songPreviewAudio = null; }
			}
		}
		if (song.youtubeId) {
			const res = await controlDesktopMusic({ action: 'play', videoId: song.youtubeId, volume: songGain100(), start: song.start });
			if (res?.desktop) {
				if (songPreviewLoading === key) songPreviewLoading = '';
				return;
			}
		}
		songPreviewKey = '';
		songPreviewLoading = '';
	}

	async function toggleProfileSong() {
		const song = look?.profileSong;
		if (!song) return;
		// Pause immediately if playing or loading (works for both local cached <audio> and hidden Electron player).
		if (songPlaying || songStatus === 'loading' || songStatus === 'playing') {
			stopSongPoll();
			stopAnalyser();
			if (profileAudio) profileAudio.pause();
			else await controlDesktopMusic({ action: 'pause' });
			songPlaying = false;
			songStatus = 'paused';
			return;
		}
		// Resume existing local cached <audio> instantaneously (0ms)!
		if (profileAudio && profileAudio.src) {
			profileAudio.muted = songVolume <= 0;
			profileAudio.volume = songGain();
			void profileAudio.play().then(() => {
				songPlaying = true;
				songStatus = 'playing';
				if (profileAudio) attachAnalyser(profileAudio);
			}).catch(() => { songPlaying = false; songStatus = 'idle'; });
			return;
		}
		if (song.youtubeId) {
			// 1st priority: play directly from local disk cache (~0ms instant start + real Web Audio analyser!).
			if (await playLocalCachedAudio(song.youtubeId, song.start)) return;
			// Not cached yet: play via hidden Electron player AND cache to disk simultaneously for instant future loads.
			songPlaying = true;
			songStatus = 'loading';
			songStartAt = song.start ?? 0;
			const res = await controlDesktopMusic({ action: 'play', videoId: song.youtubeId, volume: songGain100(), start: song.start });
			void fetch(`/api/profile-song/cache/${encodeURIComponent(song.youtubeId)}${person.me ? '?mine=1' : ''}`, { method: 'POST' }).catch(() => {});
			if (res?.desktop) {
				if (res.status === 'playing') songStatus = 'playing';
				startSongPoll(song.youtubeId);
				return;
			}
		}
		const src = audioSrcFor(song);
		if (!src) { songPlaying = false; songStatus = 'idle'; return; }
		const a = new Audio(src);
		a.loop = true;
		a.muted = songVolume <= 0;
		a.volume = songGain();
		a.onplaying = () => { songStatus = 'playing'; songPlaying = true; attachAnalyser(a); };
		a.onwaiting = () => { if (songPlaying) songStatus = 'loading'; };
		profileAudio = a;
		songStatus = 'loading';
		void a.play().then(() => { songPlaying = true; songStatus = 'playing'; attachAnalyser(a); }).catch(() => { songPlaying = false; songStatus = 'idle'; });
	}

	function tryTheirLook() {
		const al = look?.appLook;
		const nameColor = look?.colors?.[0];
		const profileColor = /^#[0-9a-f]{6}$/i.test(person.color ?? '') ? person.color : undefined;
		const resolvedAccent = al?.accent ?? profileColor ?? nameColor ?? (color.startsWith('#') ? color : undefined);
		// (Each Catalog now sends its look by itself, online.ts shareAppLook; an older one shows its color.)
		// Their background and logo come along when their Catalog sends a logo (4.15 on): then no
		// background means they have none (src/lib/lookPictures.ts).
		const sendsPictures = Boolean(al?.logo);
		lookPreview.start({
			ownerName: person.name,
			ownerId: person.id,
			theme: al?.theme,
			accent: resolvedAccent,
			customTheme: (al?.customTheme as never) ?? null,
			look: (al?.look as never) ?? null,
			...(sendsPictures ? { background: friendBackground(person.id, al?.background ?? null), logo: friendLogo(person.id, al?.logo ?? null) } : {})
		});
	}
	/**
	 * The profile picture, changed here too (owner, 2026-11-26: only Settings → Online had it): one
	 * picked and not saved yet (a data: address), or the saved one taken away. Moved and zoomed in
	 * the round box first, the same as Settings → Online.
	 */
	let newAvatar = $state<string | null>(null);
	let avatarRemoved = $state(false);
	let avatarNote = $state('');
	let avatarBox = $state<HTMLInputElement | null>(null);
	let adjustingAvatar = $state<{ file: File; url: string } | null>(null);
	const hasAvatar = $derived(editing ? Boolean(newAvatar) || (!avatarRemoved && Boolean(person.avatar)) : Boolean(person.avatar));

	function pickAvatar(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (avatarBox) avatarBox.value = '';
		if (!file) return;
		avatarNote = '';
		adjustingAvatar = { file, url: URL.createObjectURL(file) };
	}

	function stopAdjustingAvatar() {
		if (adjustingAvatar) URL.revokeObjectURL(adjustingAvatar.url);
		adjustingAvatar = null;
	}

	async function applyAvatar(fit: Fit) {
		const file = adjustingAvatar?.file;
		stopAdjustingAvatar();
		if (!file) return;
		try {
			newAvatar = await squarePicture(file, fit);
			avatarRemoved = false;
		} catch {
			avatarNote = t("That file isn't a picture Catalog can read.");
		}
	}

	function removeAvatar() {
		newAvatar = null;
		avatarRemoved = true;
		avatarNote = '';
	}

	// While editing, the header shows what's being picked, before it's saved.
	const shownColor = $derived(editing ? pickedColor : person.color);
	/**
	 * With no color picked, the picture's own (owner, 2026-11-15: "like discord where it takes the
	 * average color"): the average of its colorful pixels, worked out here from the avatar.
	 */
	let pictureColor = $state('');
	$effect(() => {
		const src = person.avatar ? `/api/online/avatar/${person.id}?v=${person.avatar}` : '';
		// No picture: the color behind their letter (the same as the avatar shows).
		pictureColor = src ? '' : letterColor(person.id);
		if (!src) return;
		const image = new Image();
		image.onload = () => (pictureColor = averageColor(image) || letterColor(person.id));
		image.onerror = () => (pictureColor = letterColor(person.id));
		image.src = src;
	});
	function averageColor(image: HTMLImageElement): string {
		try {
			const size = 32;
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = size;
			const context = canvas.getContext('2d', { willReadFrequently: true });
			if (!context) return '';
			context.drawImage(image, 0, 0, size, size);
			const pixels = context.getImageData(0, 0, size, size).data;
			let r = 0, g = 0, b = 0, weight = 0;
			for (let i = 0; i < pixels.length; i += 4) {
				if (pixels[i + 3] < 128) continue;
				const max = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
				const min = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
				// Colorful pixels count more than grey ones, so a face on white isn't averaged to grey.
				const w = 1 + ((max - min) / 255) * 6;
				r += pixels[i] * w;
				g += pixels[i + 1] * w;
				b += pixels[i + 2] * w;
				weight += w;
			}
			if (!weight) return '';
			const hex = (n: number) => Math.round(n / weight).toString(16).padStart(2, '0');
			return `#${hex(r)}${hex(g)}${hex(b)}`;
		} catch {
			return '';
		}
	}
	const color = $derived(/^#[0-9a-f]{6}$/i.test(shownColor) ? shownColor : pictureColor || 'var(--accent)');

	/* ---------------------------------------------------------- a friend: nickname, removing */

	let nicknaming = $state(false);
	let nickname = $state('');
	let removing = $state(false);
	let codeCopied = $state(false);

	/** Their friend code onto the clipboard, to send to someone who wants to add them. */
	async function copyFriendCode() {
		if (!person.code) return;
		try {
			await navigator.clipboard.writeText(person.code);
			codeCopied = true;
			setTimeout(() => (codeCopied = false), 2000);
		} catch {}
	}

	function startNickname() {
		nickname = person.realName ? person.name : '';
		nicknaming = true;
	}
	async function saveNickname(event: SubmitEvent) {
		event.preventDefault();
		await fetch('/api/online/nickname', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: person.id, nickname }) }).catch(() => null);
		nicknaming = false;
		await invalidateAll();
	}
	async function removeFriend() {
		const answer = await fetch(`/api/online/c/friends/${person.id}`, { method: 'DELETE' }).catch(() => null);
		if (answer?.ok) await goto('/?cat=friends');
		else note = t("Couldn't remove them");
	}
	const savedBanner = $derived(person.banner ? `/api/online/banner/${person.id}?v=${person.banner}` : '');
	const bannerShown = $derived(editing ? (newBanner ?? (bannerRemoved ? '' : savedBanner)) : savedBanner);
	const mergedLook = $derived.by(() => {
		void localExtrasVersion;
		const remote = readNameStyle(person.nameStyle);
		if (!person.me) return remote;
		const local = readLocalExtras(person.id);
		return {
			...remote,
			bannerDim: remote.bannerDim ?? local.bannerDim,
			bannerFit: remote.bannerFit ?? local.bannerFit,
			profileSong: remote.profileSong ?? local.profileSong,
			appLook: remote.appLook ?? local.appLook,
			bannerFlat: remote.bannerFlat ?? local.bannerFlat,
			bannerFill: remote.bannerFill ?? local.bannerFill,
			panel: remote.panel ?? local.panel,
			// (Your own picture from this computer, its settings from the meeting point once it has them.)
			pageBg: remote.pageBg || local.pageBg ? { ...(local.pageBg ?? { dim: 45, blur: 0 }), ...(remote.pageBg ?? {}), local: local.pageBg?.local } : undefined
		};
	});

	/** The picture behind the page: being picked, your own from this computer, or theirs from the meeting point. */
	const savedPageBg = $derived.by(() => {
		const bg = mergedLook.pageBg;
		if (!bg) return '';
		if (person.me && bg.local) return bg.local;
		return bg.rev ? `/api/online/look-picture/${person.id}/profile?v=${bg.rev}` : '';
	});
	const pageBgShown = $derived(editing ? (newPageBgLocal ?? (pageBgRemoved ? '' : savedPageBg)) : savedPageBg);
	$effect(() => {
		const image = pageBgShown;
		const bg = (editing ? nameDraft : mergedLook).pageBg;
		profileBackdrop.current = image ? { image, dim: bg?.dim ?? 45, blur: bg?.blur ?? 0, fit: bg?.fit ?? null } : null;
	});
	onDestroy(() => (profileBackdrop.current = null));

	/** A copy small enough for the meeting point (up to 1920 wide, as a JPEG under its limit). */
	async function pageBgCopy(file: File): Promise<string> {
		const image = await createImageBitmap(file);
		const scale = Math.min(1, 1920 / image.width);
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(image.width * scale);
		canvas.height = Math.round(image.height * scale);
		const pen = canvas.getContext('2d')!;
		pen.imageSmoothingQuality = 'high';
		pen.drawImage(image, 0, 0, canvas.width, canvas.height);
		for (const quality of [0.82, 0.7, 0.58, 0.45, 0.35]) {
			const data = canvas.toDataURL('image/jpeg', quality);
			if (data.length <= BANNER_MOST) return data;
		}
		throw new Error('too big');
	}

	async function pickPageBg(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (pageBgBox) pageBgBox.value = '';
		if (!file) return;
		pageBgNote = '';
		pageBgBusy = true;
		try {
			const body = new FormData();
			body.set('file', file);
			const [copy, kept] = await Promise.all([
				pageBgCopy(file),
				fetch('/api/media', { method: 'POST', body }).then((r) => (r.ok ? (r.json() as Promise<{ url: string }>) : null))
			]);
			if (!kept?.url) throw new Error('not kept');
			newPageBg = copy;
			newPageBgLocal = kept.url;
			pageBgRemoved = false;
			// A new picture starts in the middle, not zoomed.
			nameDraft = { ...nameDraft, pageBg: { dim: nameDraft.pageBg?.dim ?? 45, blur: nameDraft.pageBg?.blur ?? 0 } };
		} catch {
			pageBgNote = t("That file isn't a picture Catalog can read.");
		} finally {
			pageBgBusy = false;
		}
	}

	function removePageBg() {
		newPageBg = null;
		newPageBgLocal = null;
		pageBgRemoved = true;
		pageBgNote = '';
		nameDraft = { ...nameDraft, pageBg: undefined };
	}
	function setPageBg(change: Partial<NonNullable<NameStyle['pageBg']>>) {
		nameDraft = { ...nameDraft, pageBg: { dim: 45, blur: 0, ...(nameDraft.pageBg ?? {}), ...change } };
	}
	const look = $derived(editing ? nameDraft : mergedLook);
	// Your own song, kept on this computer so it plays at once.
	$effect(() => {
		const id = person.me ? mergedLook.profileSong?.youtubeId : undefined;
		const account = person.id;
		if (id) untrack(() => tellMySong(account, id));
	});

	/*
	 * The song player can sit anywhere on the header (owner, 2026-12-09: "it should just be allowed
	 * to go like anywhere ... as long as its on the background or like floating a little off of
	 * it"). While editing it's dragged (or moved with the arrow keys); where it is is kept as 0–1
	 * across and down the room it can move in, so it lands in the same place at any window width.
	 * The room: the header, from a little past its top and sides down to the buttons along its
	 * bottom (never over them). Phones keep it in the header's flow, under the name.
	 */
	const EDIT_TABS = [
		{ id: 'about', label: 'About' },
		{ id: 'name', label: 'Name' },
		{ id: 'banner', label: 'Banner' },
		{ id: 'background', label: 'Page background' },
		{ id: 'song', label: 'Theme song' },
		{ id: 'favorites', label: 'Favorites' }
	] as const;
	let editTab = $state<(typeof EDIT_TABS)[number]['id']>('about');
	/** Whether friends can try this profile's look (also in Settings → Online); changes at once, not on Save. */
	let lookShared = $state(true);
	$effect(() => {
		if (!editing) return;
		void fetch('/api/online/look-sharing').then((r) => (r.ok ? r.json() : null)).then((a) => { if (a) lookShared = a.on !== false; }).catch(() => {});
	});
	async function setLookShared(on: boolean) {
		lookShared = on;
		await fetch('/api/online/look-sharing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => {});
	}

	const SONG_OVERHANG = 24;
	/** How far under the name row the player's top can go. */
	const SONG_BELOW_NAMES = 40;
	let headerBox = $state<HTMLElement | null>(null);
	let whoBox = $state<HTMLElement | null>(null);
	let actionBarBox = $state<HTMLElement | null>(null);
	let whoH = $state(0);
	/** The picture, name and friend code, in a box the player never covers (owner, 2026-12-10). */
	let idBox = $state<HTMLElement | null>(null);
	let idW = $state(0);
	let idH = $state(0);
	let headerW = $state(0);
	let headerH = $state(0);
	let songW = $state(0);
	let songH = $state(0);
	let wideScreen = $state(typeof window === 'undefined' ? true : window.matchMedia('(min-width: 781px)').matches);
	$effect(() => {
		const mq = window.matchMedia('(min-width: 781px)');
		const update = () => (wideScreen = mq.matches);
		mq.addEventListener('change', update);
		return () => mq.removeEventListener('change', update);
	});
	type SongDrag = { x0: number; y0: number; left0: number; top0: number; left: number; top: number; snapped: boolean };
	let songDrag = $state<SongDrag | null>(null);

	/** Where the name row ends, in the header's own pixels. */
	function whoBottom() {
		void whoH;
		return whoBox ? whoBox.offsetTop + whoH : headerH;
	}
	/**
	 * Where the player can go, in the header's own pixels: from a little above and beside the header
	 * down to just under the name row. Lower down, the buttons move under it and the header grows.
	 */
	function songRoom() {
		void headerW;
		void headerH;
		return {
			left: -SONG_OVERHANG,
			top: -SONG_OVERHANG,
			spanX: Math.max(0, headerW + 2 * SONG_OVERHANG - songW),
			spanY: Math.max(0, whoBottom() + SONG_BELOW_NAMES + SONG_OVERHANG)
		};
	}
	/** Moves a spot (header pixels) the least it takes to clear the name box, staying in the room. */
	function clearOfNames(left: number, top: number): { left: number; top: number } {
		void idW;
		void idH;
		if (!idBox || !whoBox) return { left, top };
		const gap = 10;
		const box = {
			left: whoBox.offsetLeft + idBox.offsetLeft,
			top: whoBox.offsetTop + idBox.offsetTop,
			right: whoBox.offsetLeft + idBox.offsetLeft + idW,
			bottom: whoBox.offsetTop + idBox.offsetTop + idH
		};
		const overlaps = left < box.right + gap && left + songW > box.left - gap && top < box.bottom + gap && top + songH > box.top - gap;
		if (!overlaps) return { left, top };
		const room = songRoom();
		const fits = (l: number, t: number) => l >= room.left - 0.5 && l <= room.left + room.spanX + 0.5 && t >= room.top - 0.5 && t <= room.top + room.spanY + 0.5;
		const choices = [
			{ left: box.right + gap, top },
			{ left: box.left - songW - gap, top },
			{ left, top: box.top - songH - gap },
			{ left, top: box.bottom + gap }
		].filter((c) => fits(c.left, c.top));
		if (!choices.length) return { left, top: box.bottom + gap };
		choices.sort((a, b) => Math.abs(a.left - left) + Math.abs(a.top - top) - (Math.abs(b.left - left) + Math.abs(b.top - top)));
		return choices[0];
	}
	const songFree = $derived(Boolean(wideScreen && look?.profileSong && typeof look.profileSong.x === 'number' && typeof look.profileSong.y === 'number'));
	const songSpotPx = $derived.by(() => {
		const song = look?.profileSong;
		if (songDrag) return { left: songDrag.left, top: songDrag.top };
		if (!song || typeof song.x !== 'number' || typeof song.y !== 'number') return null;
		const room = songRoom();
		return clearOfNames(room.left + song.x * room.spanX, room.top + song.y * room.spanY);
	});
	/**
	 * Below the name row: over the buttons, they move down out of its way; beside them, they stay and
	 * the header only grows enough to hold it (owner, 2026-12-10: the card got massive).
	 */
	const songLayout = $derived.by(() => {
		void headerW;
		if (!(songFree || songDrag) || !songSpotPx) return { push: 0, height: 0 };
		const bottom = songSpotPx.top + songH;
		const below = whoBottom();
		if (bottom + 12 <= below) return { push: 0, height: 0 };
		let buttonsEnd = 0;
		if (actionBarBox) {
			for (const child of Array.from(actionBarBox.children) as HTMLElement[]) buttonsEnd = Math.max(buttonsEnd, child.offsetLeft + child.offsetWidth);
			buttonsEnd += actionBarBox.offsetLeft;
		}
		if (songSpotPx.left > buttonsEnd + 16) return { push: 0, height: Math.round(bottom + 22) };
		return { push: Math.round(bottom + 12 - below), height: 0 };
	});

	function startSongDrag(e: PointerEvent) {
		if (e.button !== 0 || !headerBox) return;
		const slot = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect();
		const head = headerBox.getBoundingClientRect();
		if (!slot) return;
		e.preventDefault();
		const left = slot.left - head.left;
		const top = slot.top - head.top;
		songW = slot.width;
		songH = slot.height;
		songDrag = { x0: e.clientX, y0: e.clientY, left0: left, top0: top, left, top, snapped: false };
		// On the window: the grab cover is rebuilt when the player first leaves the name's row.
		window.addEventListener('pointermove', moveSongDrag);
		window.addEventListener('pointerup', endSongDrag);
		window.addEventListener('pointercancel', endSongDrag);
	}
	function moveSongDrag(e: PointerEvent) {
		if (!songDrag) return;
		const room = songRoom();
		let left = Math.min(room.left + room.spanX, Math.max(room.left, songDrag.left0 + e.clientX - songDrag.x0));
		let top = Math.min(room.top + room.spanY, Math.max(room.top, songDrag.top0 + e.clientY - songDrag.y0));
		// Pulled to the middle when it's nearly there, with a line to show it.
		const middle = (headerW - songW) / 2;
		let snapped = Math.abs(left - middle) < 10;
		if (snapped) left = middle;
		// Never over the name box: slides around it.
		const clear = clearOfNames(left, top);
		if (clear.left !== left) snapped = false;
		({ left, top } = clear);
		songDrag = { ...songDrag, left, top, snapped };
	}
	function endSongDrag() {
		window.removeEventListener('pointermove', moveSongDrag);
		window.removeEventListener('pointerup', endSongDrag);
		window.removeEventListener('pointercancel', endSongDrag);
		const drag = songDrag;
		songDrag = null;
		if (!drag || !nameDraft.profileSong) return;
		if (Math.abs(drag.left - drag.left0) + Math.abs(drag.top - drag.top0) < 4) return;
		placeSong(drag.left, drag.top);
	}
	/** Keeps a spot in header pixels as 0–1, with the nearest old spot for older Catalogs and phones. */
	function placeSong(left: number, top: number) {
		if (!nameDraft.profileSong) return;
		const room = songRoom();
		const x = room.spanX ? (left - room.left) / room.spanX : 0.5;
		const y = room.spanY ? (top - room.top) / room.spanY : 0;
		const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
		const pos: SongPlayerPos = y < 0.45 && x > 0.55 ? 'right' : x < 0.35 ? 'left' : 'center';
		nameDraft = { ...nameDraft, profileSong: { ...nameDraft.profileSong, x: clamp(x), y: clamp(y), pos } };
	}
	function nudgeSong(e: KeyboardEvent) {
		const step = e.shiftKey ? 40 : 10;
		const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
		const slot = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect();
		if (!d || !headerBox || !slot) return;
		e.preventDefault();
		const head = headerBox.getBoundingClientRect();
		songW = slot.width;
		songH = slot.height;
		const room = songRoom();
		const spot = clearOfNames(
			Math.min(room.left + room.spanX, Math.max(room.left, slot.left - head.left + d[0])),
			Math.min(room.top + room.spanY, Math.max(room.top, slot.top - head.top + d[1]))
		);
		placeSong(spot.left, spot.top);
	}
	function resetSongSpot() {
		if (!nameDraft.profileSong) return;
		const { x: _x, y: _y, ...rest } = nameDraft.profileSong;
		nameDraft = { ...nameDraft, profileSong: { ...rest, pos: 'right' } };
	}
	/** Their color behind the whole header, as a picture would be (no picture set). */
	const colorFill = $derived(!bannerShown && Boolean(look?.bannerFill));
	const activeBannerFit = $derived(editing ? bannerFitDraft : (look?.bannerFit ?? null));
	const activeBannerDim = $derived(look?.bannerDim ?? 45);

	// Auto-play a friend's MySpace theme song when visiting their profile (on by default; turned off in
	// this page's ⋯ menu or Settings → Online, then it plays only when Play is pressed).
	// Local disk cache makes playback ~0ms instant with real Web Audio bars; if uncached, caches silently in background.
	let profileAutoPlay = $state(typeof window !== 'undefined' && localStorage.getItem('catalog:profile-music') !== '0');
	function setProfileAutoPlay(on: boolean) {
		profileAutoPlay = on;
		try { localStorage.setItem('catalog:profile-music', on ? '1' : '0'); } catch {}
	}

	/** Right-click on a profile's song player: play or stop it, songs playing by themselves, YouTube. */
	let songMenu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	function openSongMenu(event: MouseEvent, song: NonNullable<NameStyle['profileSong']>) {
		if (editing) return;
		const going = songPlaying || songStatus === 'loading' || songStatus === 'playing';
		const items: MenuItem[] = [
			going ? { label: t('Stop the song'), run: stopProfileAudio } : { label: t('Play the song'), run: () => void toggleProfileSong() },
			...(person.me
				? []
				: [{ label: profileAutoPlay ? t("Don't play songs when a profile opens") : t('Play songs when a profile opens'), run: () => setProfileAutoPlay(!profileAutoPlay) }]),
			...(song.youtubeId
				? [
						'-' as const,
						{
							label: t('Open on YouTube'),
							run: () => window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(song.youtubeId!)}${song.start ? `&t=${song.start}s` : ''}`, '_blank', 'noopener,noreferrer')
						}
					]
				: [])
		];
		songMenu = { at: menuAt(event, items.length), items };
	}
	const songActive = $derived(songStatus === 'playing' && songVolume > 0);
	const songBusy = $derived(songStatus === 'loading' && songPlaying);
	// Only another song (or editing) starts this again. The rest is untracked: the volume read while
	// starting made every volume change restart the song (2026-12-10).
	$effect(() => {
		const song = !editing ? look?.profileSong : undefined;
		const me = person.me;
		return untrack(() => startProfileSong(song, me));
	});
	function startProfileSong(song: NonNullable<NameStyle['profileSong']> | undefined, me: boolean | undefined): (() => void) | undefined {
		stopProfileAudio();
		songCached = false;
		if (!song || typeof window === 'undefined') return;
		const shouldAutoPlay = !me && profileAutoPlay;
		let cancelled = false;
		if (song.youtubeId) {
			const vid = song.youtubeId;
			void (async () => {
				if (shouldAutoPlay) {
					// Kept on this computer: plays at once from the file.
					if (await playLocalCachedAudio(vid, song.start)) return;
					if (cancelled) return;
					// Not kept yet: played in the hidden YouTube window, and fetched to keep once this
					// profile is left, so the next visit plays at once.
					songPlaying = true;
					songStatus = 'loading';
					songStartAt = song.start ?? 0;
					const res = await controlDesktopMusic({ action: 'play', videoId: vid, volume: songGain100(), start: song.start });
					void fetch(`/api/profile-song/cache/${encodeURIComponent(vid)}`, { method: 'POST' }).catch(() => {});
					if (cancelled) return;
					if (res?.desktop) {
						if (res.status === 'playing') songStatus = 'playing';
						startSongPoll(vid);
					}
					return;
				}
				// Your own profile (or auto-play off): fetched to keep while Catalog is quiet, so Play is instant.
				const r = await fetch(`/api/profile-song/cache/${encodeURIComponent(vid)}${me ? '?mine=1' : ''}`, { method: 'POST' }).then((x) => x.json().catch(() => null)).catch(() => null);
				if (!cancelled && r?.cached) songCached = true;
			})();
			return () => { cancelled = true; stopProfileAudio(); };
		}
		if (!shouldAutoPlay) return;
		const src = audioSrcFor(song);
		if (!src) return;
		const a = new Audio(src);
		a.loop = true;
		a.muted = songVolume <= 0;
		a.volume = songGain();
		a.onplaying = () => { if (!cancelled) { songPlaying = true; songStatus = 'playing'; attachAnalyser(a); } };
		profileAudio = a;
		songStatus = 'loading';
		void a.play().then(() => { if (!cancelled) { songPlaying = true; songStatus = 'playing'; attachAnalyser(a); } }).catch(() => { songPlaying = false; songStatus = 'idle'; });
		return () => { cancelled = true; stopProfileAudio(); };
	}

	function startEditing() {
		stopProfileAudio();
		bio = person.bio;
		pickedColor = person.color || '';
		favorites = [...person.favorites];
		search = '';
		found = [];
		newBanner = null;
		bannerRemoved = false;
		bannerNote = '';
		newPageBg = null;
		newPageBgLocal = null;
		pageBgRemoved = false;
		pageBgNote = '';
		newAvatar = null;
		const parsed = mergedLook;
		bannerFitDraft = parsed.bannerFit ? { ...parsed.bannerFit } : { ...DEFAULT_FIT };
		songQuery = '';
		songResults = [];
		avatarRemoved = false;
		avatarNote = '';
		// (One color lit up, saved as the effect 'glow' before, is one color with Glow on here.)
		nameDraft = parsed.effect === 'glow' ? { ...parsed, effect: 'solid', glow: true } : { ...parsed };
		// (Each font's sample is drawn in that font.)
		for (const font of FONTS) loadFont(font.id);
		editing = true;
	}

	// Settings → Online's "Banner, name style and favorites" opens it ready to edit.
	let editAsked = false;
	$effect(() => {
		if (person.me && !editAsked && page.url.searchParams.get('edit') === '1') {
			editAsked = true;
			startEditing();
		}
	});

	/* The banner: kept at most 1500 px wide and half as tall, as a JPEG, so it stays small. A
	   moving GIF is kept as it is when it's small enough (else its first picture is used). */
	const BANNER_MOST = 700_000;
	const GIF_MOST = 500_000;

	const fileAsData = (file: File) =>
		new Promise<string>((done, failed) => {
			const reader = new FileReader();
			reader.onload = () => done(String(reader.result));
			reader.onerror = () => failed(reader.error);
			reader.readAsDataURL(file);
		});

	async function bannerFrom(file: File): Promise<string> {
		if (file.type === 'image/gif' && file.size <= GIF_MOST) return fileAsData(file);
		if (file.type === 'image/gif') bannerNote = t('That GIF is over 500 KB, so it was kept as a still picture.');
		const image = await createImageBitmap(file);
		// The middle of a tall picture: at most half as tall as it is wide.
		const cropHeight = Math.min(image.height, Math.round(image.width / 2));
		const scale = Math.min(1, 1500 / image.width);
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(image.width * scale);
		canvas.height = Math.round(cropHeight * scale);
		const pen = canvas.getContext('2d')!;
		pen.imageSmoothingQuality = 'high';
		pen.drawImage(image, 0, (image.height - cropHeight) / 2, image.width, cropHeight, 0, 0, canvas.width, canvas.height);
		for (const quality of [0.85, 0.75, 0.6, 0.45]) {
			const data = canvas.toDataURL('image/jpeg', quality);
			if (data.length <= BANNER_MOST) return data;
		}
		throw new Error('too big');
	}

	async function pickBanner(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (bannerBox) bannerBox.value = '';
		if (!file) return;
		bannerNote = '';
		try {
			newBanner = await bannerFrom(file);
			bannerRemoved = false;
		} catch {
			bannerNote = t("That file isn't a picture Catalog can read.");
		}
	}

	function removeBanner() {
		newBanner = null;
		bannerRemoved = true;
		bannerNote = '';
	}

	function setEffect(effect: NameStyle['effect']) {
		const colors = [...nameDraft.colors];
		if (!colors[0]) colors[0] = effect === 'gradient' ? GRADIENTS[0][0] : '#e994c2';
		if (effect === 'gradient' && !colors[1]) colors[1] = GRADIENTS[0][1];
		nameDraft = { ...nameDraft, effect, colors: effect === 'gradient' ? colors.slice(0, 2) : colors.slice(0, 1) };
	}

	function setNameColor(which: 0 | 1, value: string) {
		const colors = [...nameDraft.colors];
		colors[which] = value;
		if (which === 1 && !colors[0]) colors[0] = value;
		nameDraft = { ...nameDraft, colors };
	}

	function lookFor(text: string) {
		search = text;
		clearTimeout(searchTimer);
		if (text.trim().length < 2) {
			found = [];
			return;
		}
		searchTimer = setTimeout(async () => {
			const answer = await fetch(`/api/search?q=${encodeURIComponent(text)}`)
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null);
			type Result = { source: string; sourceId: string; title: string; year: number | null; posterUrl: string | null; categorySlug: string };
			found = ((answer?.results ?? []) as Result[]).slice(0, 8).map((r) => ({
				key: `${r.source}:${r.sourceId}`,
				title: r.title,
				year: r.year ? String(r.year) : '',
				type: watchTypeOf(r),
				poster: r.posterUrl ?? ''
			}));
		}, 300);
	}

	function addFavorite(item: Titled) {
		if (favorites.length >= 8 || favorites.some((one) => one.key === item.key)) return;
		favorites = [...favorites, item];
		search = '';
		found = [];
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		saving = true;
		// The picture is kept with the name (Settings → Online's /v1/me), apart from the rest.
		if (newAvatar || avatarRemoved) {
			const pictureSaved = await fetch('/api/online/c/me', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatar: newAvatar ?? '' }) }).catch(() => null);
			if (!pictureSaved?.ok) {
				saving = false;
				const answer = await pictureSaved?.json().catch(() => null);
				note = answer?.error ? `${t("Couldn't save the picture")}: ${answer.error}` : t("Couldn't save the picture");
				return;
			}
			newAvatar = null;
			avatarRemoved = false;
		}
		const currentAppLook = {
			...(typeof page.data.theme === 'string' ? { theme: page.data.theme } : {}),
			...(typeof page.data.accent === 'string' ? { accent: page.data.accent } : {}),
			...(page.data.customTheme ? { customTheme: page.data.customTheme } : {}),
			...(page.data.look ? { look: page.data.look } : {})
		};
		const draftToSave: NameStyle = {
			...nameDraft,
			bannerFit: bannerRemoved ? undefined : bannerFitDraft,
			appLook: currentAppLook,
			pageBg: pageBgRemoved || !nameDraft.pageBg ? undefined : { ...nameDraft.pageBg, local: newPageBgLocal ?? nameDraft.pageBg.local }
		};
		saveLocalExtras(person.id, draftToSave);
		tellMySong(person.id, draftToSave.profileSong?.youtubeId);
		const response = await fetch('/api/online/c/profile', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				bio,
				color: pickedColor,
				favorites,
				nameStyle: nameStyleToSave(draftToSave),
				// (Left out when it didn't change, so the picture isn't sent again.)
				...(newBanner ? { banner: newBanner } : bannerRemoved ? { banner: '' } : {}),
				...(newPageBg ? { pageBackground: newPageBg } : pageBgRemoved ? { pageBackground: '' } : {})
			})
		}).catch(() => null);
		saving = false;
		if (response?.ok) {
			await invalidateAll();
			editing = false;
			note = '';
		} else {
			const answer = await response?.json().catch(() => null);
			note = answer?.error ? `${t("Couldn't save it")}: ${answer.error}` : t("Couldn't save it");
			// (A picture that was saved shows everywhere all the same.)
			await invalidateAll();
		}
	}
</script>

<svelte:head><title>{person.name} · Catalog</title></svelte:head>

{#if songMenu}
	<ContextMenu at={songMenu.at} items={songMenu.items} close={() => (songMenu = null)} />
{/if}

{#snippet songSlot(song: NonNullable<NameStyle['profileSong']>)}
	<div
		class="song-slot pos-{song.pos ?? 'right'}"
		class:free={songFree || Boolean(songDrag)}
		class:dragging={Boolean(songDrag)}
		style:left={songSpotPx && (songFree || songDrag) ? `${songSpotPx.left}px` : undefined}
		style:top={songSpotPx && (songFree || songDrag) ? `${songSpotPx.top}px` : undefined}
		bind:offsetWidth={songW}
		bind:offsetHeight={songH}
		oncontextmenu={(e) => openSongMenu(e, song)}
		role="group"
		aria-label={t('Theme song')}
	>
		{#if editing}
			<!-- While editing: picked up and put anywhere on the header (owner, 2026-12-09). -->
			<button
				type="button"
				class="song-grab"
				title={t('Drag to move')}
				aria-label={t('Song player: drag, or use the arrow keys, to move it')}
				onpointerdown={startSongDrag}
				onkeydown={nudgeSong}
			>
				<span class="song-grab-tag">
					<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
					{t('Drag to move')}
				</span>
			</button>
		{/if}
		<ProfileSongPlayer
			{song}
			playing={songPlaying}
			busy={songBusy}
			active={songActive}
			volume={songVolume}
			progress={songProgress}
			{liveBars}
			onToggle={toggleProfileSong}
			onRestart={restartProfileSong}
			onStop={stopProfileAudio}
			onVolume={setSongVolume}
			onSeek={seekProfileSong}
		/>
	</div>
{/snippet}

<BackBar href="/?cat=friends" label="Friends" />

<svelte:window onclick={() => { moreMenuOpen = false; }} onkeydown={(e) => { if (e.key === 'Escape') moreMenuOpen = false; }} />

<article class="profile" style:--profile={color}>
	<!-- Editing: the profile on top as friends will see it, the editor under it (owner, 2026-12-09: side by side left too much empty space). -->
	<div class="studio" class:editing>
	<div class="studio-preview">
	<header
		class:has-banner={Boolean(bannerShown) || colorFill}
		data-size={look?.bannerSize ?? 'medium'}
		bind:this={headerBox}
		bind:clientWidth={headerW}
		bind:clientHeight={headerH}
		style:min-height={songLayout.height ? `${songLayout.height}px` : undefined}
		class:song-moving={Boolean(songDrag)}
	>
		<div
			class="band"
			class:picture={Boolean(bannerShown)}
			class:fill={colorFill}
			class:flat={Boolean(look?.bannerFlat)}
			data-size={look?.bannerSize ?? 'medium'}
			style:--banner-dim={activeBannerDim / 100}
			aria-hidden="true"
		>
			{#if bannerShown}
				<img class="band-img" src={bannerShown} alt="" style={activeBannerFit ? fitStyle(activeBannerFit) : undefined} />
			{/if}
		</div>
		<div class="who" bind:this={whoBox} bind:offsetHeight={whoH}>
			<!-- While editing, the picture being picked (or the letter, when it's taken away). -->
			<div
				class="id-box"
				data-panel={look?.panel?.style ?? 'blur'}
				data-shape={look?.panel?.shape ?? 'side'}
				style:--panel-color={look?.colors?.[0] || (pickedColor && editing ? pickedColor : person.color) || null}
				bind:this={idBox}
				bind:offsetWidth={idW}
				bind:offsetHeight={idH}
			>
			<Avatar id={person.id} name={person.name} rev={editing && avatarRemoved ? 0 : person.avatar} src={editing ? (newAvatar ?? '') : ''} size={112} />
			<div class="names">
				<h1><StyledName name={person.name} {look} /></h1>
				{#if person.realName}<p class="faint real-name">{person.realName}</p>{/if}
				<!-- On two lines, so the name's box stays narrow (owner, 2026-12-10). -->
				<p class="faint">{t('Joined Catalog')} {monthYear(person.joined)}</p>
				{#if person.friendsSince || person.mutual}
					<p class="faint">
						{#if person.friendsSince}{t('Friends since')} {monthYear(person.friendsSince)}{/if}
						{#if person.friendsSince && person.mutual}{' · '}{/if}
						{#if person.mutual}{person.mutual} {person.mutual === 1 ? t('friend in common') : t('friends in common')}{/if}
					</p>
				{/if}
				{#if person.code}
					<p class="friend-code">
						<span class="faint">{person.me ? t('My friend code') : t('Friend code')}</span>
						<strong class="tabular">{person.code}</strong>
						<button type="button" class="link" onclick={copyFriendCode}>{codeCopied ? t('Copied') : t('Copy')}</button>
					</p>
				{/if}
				{#if person.watching}
					<p class="now"><span class="dot" aria-hidden="true"></span>{t('Watching')} <strong>{label(person.watching)}</strong></p>
				{/if}
			</div>
			</div>
			{#if look?.profileSong && !songFree && !songDrag}
				{@render songSlot(look.profileSong)}
			{/if}
		</div>
		{#if look?.profileSong && (songFree || songDrag) && songSpotPx}
			{#if songDrag?.snapped}<span class="song-guide" aria-hidden="true"></span>{/if}
			{@render songSlot(look.profileSong)}
		{/if}
		<div class="action-bar" bind:this={actionBarBox} style:margin-top={songLayout.push ? `${songLayout.push}px` : undefined}>
			{#if person.me}
				<button type="button" class="pill-btn primary" disabled={editing} onclick={startEditing}>
					<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
					{editing ? t('Editing profile') : t('Edit profile')}
				</button>
				{#if !person.hidden}
					<a class="pill-btn" href="/friends/{person.id}/library">
						<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>
						{t('My library as friends see it')}
					</a>
				{/if}
				{#each data.years as year (year)}
					<a class="pill-btn" href="/wrapped?year={year}">
						<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/></svg>
						{year} Wrapped
					</a>
				{/each}
			{:else}
				{#if !person.hidden}
					<a class="pill-btn primary" href="/friends/{person.id}/library">
						<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>
						{t('Library')}
					</a>
				{/if}
				{#if person.watching?.room}
					<button type="button" class="pill-btn primary" onclick={watchAlong}>
						<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>
						{t('Watch along')}
					</button>
				{/if}
				<a class="pill-btn" href="/messages?with={person.id}">
					<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
					{t('Messages')}
				</a>
				<button type="button" class="pill-btn" onclick={() => openChat({ id: person.id, name: person.name })}>
					<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>
					{t('Whisper')}
				</button>
				{#if look?.appLook && !look.appLook.closed}
				<button type="button" class="pill-btn" onclick={tryTheirLook}>
					<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6Z"/></svg>
					{t('Try their look')}
				</button>
				{/if}
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
				<div class="more-wrap" onclick={(e) => e.stopPropagation()}>
					<button type="button" class="pill-btn icon-only" aria-label="More friend actions" aria-expanded={moreMenuOpen} onclick={() => (moreMenuOpen = !moreMenuOpen)}>
						<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
					</button>
					{#if moreMenuOpen}
						<div class="more-menu" role="menu">
							<button type="button" role="menuitem" onclick={() => { moreMenuOpen = false; startNickname(); }}>
								{t('Set nickname')}
							</button>
							<button type="button" role="menuitemcheckbox" aria-checked={profileAutoPlay} class="check-item" onclick={() => { moreMenuOpen = false; setProfileAutoPlay(!profileAutoPlay); }}>
								<span class="check-box" aria-hidden="true">{#if profileAutoPlay}<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>{/if}</span>
								{t('Play theme songs when a profile opens')}
							</button>
							<button type="button" role="menuitem" class="danger" onclick={() => { moreMenuOpen = false; removing = true; }}>
								{t('Remove friend')}
							</button>
						</div>
					{/if}
				</div>
			{/if}
		</div>
		{#if nicknaming}
			<form class="row" onsubmit={saveNickname}>
				<input type="text" bind:value={nickname} maxlength="30" placeholder={person.realName ?? person.name} aria-label="Nickname" autocomplete="off" />
				<button type="submit" class="btn btn-primary">{t('Save')}</button>
				<button type="button" class="btn" onclick={() => (nicknaming = false)}>{t('Cancel')}</button>
				<span class="faint small">{t('Only you see it.')}</span>
			</form>
		{/if}
		{#if removing}
			<div class="row">
				<span>{t('Remove')} {person.name}?</span>
				<button type="button" class="btn btn-danger" onclick={removeFriend}>{t('Remove')}</button>
				<button type="button" class="btn" onclick={() => (removing = false)}>{t('Cancel')}</button>
			</div>
		{/if}
	</header>
	{#if editing && bio.trim()}<p class="bio studio-bio">{bio}</p>{/if}
	</div>

	{#if editing}
		<form class="edit" onsubmit={save}>
			<div class="edit-head">
				<div>
					<h2 class="edit-title">{t('Edit profile')}</h2>
					<p class="faint small edit-sub">{t('Changes show on your profile above. Nothing reaches friends until you save.')}</p>
				</div>
				<div class="edit-actions">
					<button type="button" class="btn action-chip" onclick={() => (editing = false)}>{t('Cancel')}</button>
					<button type="submit" class="btn action-chip btn-primary" disabled={saving}>{saving ? '…' : t('Save changes')}</button>
				</div>
			</div>

			<div class="edit-tabs" role="tablist" aria-label="Profile parts">
				{#each EDIT_TABS as tab (tab.id)}
					<button type="button" role="tab" class:on={editTab === tab.id} aria-selected={editTab === tab.id} onclick={() => (editTab = tab.id)}>
						{t(tab.label)}
						{#if tab.id === 'favorites'}<span class="tab-count">{favorites.length}/8</span>{/if}
					</button>
				{/each}
			</div>

			<div class="edit-panel">
				{#if editTab === 'about'}
				<section class="edit-section">
					<span class="label">{t('Picture & Bio')}</span>
					<div class="color">
						<button type="button" class="btn action-chip" onclick={() => avatarBox?.click()}>{hasAvatar ? t('Change picture') : t('Choose a picture')}</button>
						{#if hasAvatar}<button type="button" class="link" onclick={removeAvatar}>{t('Remove')}</button>{/if}
						<input bind:this={avatarBox} type="file" accept="image/*" hidden onchange={pickAvatar} />
					</div>
					{#if avatarNote}<p class="small hint">{avatarNote}</p>{/if}
					{#if adjustingAvatar}
						<PictureCropDialog src={adjustingAvatar.url} title={t('Adjust your picture')} round onapply={applyAvatar} oncancel={stopAdjustingAvatar} />
					{/if}
					<label class="bio-field">
						<span class="faint small">{t('About you')}</span>
						<textarea bind:value={bio} maxlength="300" rows="3" placeholder={t('A line or two friends see on your profile')}></textarea>
					</label>
				</section>
				{/if}

				{#if editTab === 'banner'}
				<section class="edit-section">
					<span class="label">{t('Banner & Color')}</span>
					<div class="color">
						<button type="button" class="btn action-chip" onclick={() => bannerBox?.click()}>{bannerShown ? t('Change banner') : t('Choose a banner')}</button>
						{#if bannerShown}<button type="button" class="link" onclick={removeBanner}>{t('Use a color instead')}</button>{/if}
						<input bind:this={bannerBox} type="file" accept="image/*" hidden onchange={pickBanner} />
					</div>
					<p class="faint small hint">{t('Any picture, or a GIF up to 500 KB. Wide ones fit best.')}</p>
					{#if bannerNote}<p class="small hint">{bannerNote}</p>{/if}

					<div class="sub-field">
						<span class="faint small">{t('Banner size')}</span>
						<div class="banner-sizes" role="radiogroup" aria-label="Banner size">
							{#each BANNER_SIZES as sz (sz.id)}
								{@const active = (nameDraft.bannerSize ?? 'medium') === sz.id}
								<button
									type="button"
									class="size-pill"
									class:on={active}
									role="radio"
									aria-checked={active}
									onclick={() => (nameDraft = { ...nameDraft, bannerSize: sz.id === 'medium' ? undefined : sz.id })}
								>{t(sz.label)}</button>
							{/each}
						</div>
					</div>

					{#if !bannerShown}
						<div class="sub-field">
							<span class="faint small">{t('Color')}</span>
							<div class="banner-sizes" role="radiogroup" aria-label="Where the color goes">
								<button type="button" class="size-pill" class:on={!nameDraft.bannerFill} role="radio" aria-checked={!nameDraft.bannerFill} onclick={() => (nameDraft = { ...nameDraft, bannerFill: undefined })}>{t('Strip across the top')}</button>
								<button type="button" class="size-pill" class:on={Boolean(nameDraft.bannerFill)} role="radio" aria-checked={Boolean(nameDraft.bannerFill)} onclick={() => (nameDraft = { ...nameDraft, bannerFill: true })}>{t('Whole background')}</button>
							</div>
							<label class="extra">
								<input type="checkbox" checked={!nameDraft.bannerFlat} onchange={(e) => (nameDraft = { ...nameDraft, bannerFlat: e.currentTarget.checked ? undefined : true })} />
								{t('Fade to dark on the right')}
							</label>
						</div>
					{/if}
					{#if bannerShown || nameDraft.bannerFill}
						<div class="sub-field">
							<span class="faint small">{bannerShown ? t('Banner fade') : t('Darken')} ({activeBannerDim}%)</span>
							<input
								type="range"
								min="0"
								max="85"
								step="5"
								value={activeBannerDim}
								aria-label="Banner fade transparency"
								oninput={(e) => (nameDraft = { ...nameDraft, bannerDim: Number(e.currentTarget.value) })}
							/>
						</div>
					{/if}
					{#if bannerShown}
						<div class="sub-field">
							<span class="faint small">{t('Banner zoom & position')}</span>
							<PictureAdjust src={bannerShown} bind:fit={bannerFitDraft} aspect={2.8} width={300} />
						</div>
					{/if}

					<div class="sub-head">
						<span class="label">{t('Behind your name')}</span>
					</div>
					{#if bannerShown || nameDraft.bannerFill}
					<div class="sub-field">
						<span class="faint small">{t('Look')}</span>
						<div class="banner-sizes" role="radiogroup" aria-label="What sits behind your name">
							{#each PANEL_STYLES as ps (ps.id)}
								{@const on = (nameDraft.panel?.style ?? 'blur') === ps.id}
								<button type="button" class="size-pill" class:on role="radio" aria-checked={on} onclick={() => (nameDraft = { ...nameDraft, panel: { ...nameDraft.panel, style: ps.id } })}>{t(ps.label)}</button>
							{/each}
						</div>
					</div>
					<div class="sub-field">
						<span class="faint small">{t('Shape')}</span>
						<div class="shape-options" role="radiogroup" aria-label="Its shape">
							{#each PANEL_SHAPES as sh (sh.id)}
								{@const on = (nameDraft.panel?.shape ?? 'side') === sh.id}
								<button type="button" class="shape-option" class:on role="radio" aria-checked={on} title={t(sh.label)} onclick={() => (nameDraft = { ...nameDraft, panel: { ...nameDraft.panel, shape: sh.id } })}>
									<span class="shape-sample" data-shape={sh.id} aria-hidden="true"><i></i></span>
									<span class="shape-name">{t(sh.label)}</span>
								</button>
							{/each}
						</div>
					</div>
					{:else}
						<p class="faint small hint">{t('Choose a banner, or set the color to Whole background, to pick what sits behind your name and its shape.')}</p>
					{/if}
					<label class="color sub-field">
						<span class="faint small">{bannerShown ? t('Color (behind the picture)') : t('Accent color')}</span>
						<input type="color" value={pickedColor || '#e994c2'} oninput={(e) => (pickedColor = e.currentTarget.value)} />
						{#if pickedColor}<button type="button" class="link" onclick={() => (pickedColor = '')}>{t('Use the accent')}</button>{/if}
					</label>
				</section>
				{/if}

				{#if editTab === 'background'}
				<section class="edit-section">
					<span class="label">{t('Page background')}</span>
					<div class="color">
						<button type="button" class="btn action-chip" disabled={pageBgBusy} onclick={() => pageBgBox?.click()}>{pageBgBusy ? t('Getting it ready…') : pageBgShown ? t('Change picture') : t('Choose a picture')}</button>
						{#if pageBgShown}<button type="button" class="link" onclick={removePageBg}>{t('Remove')}</button>{/if}
						<input bind:this={pageBgBox} type="file" accept="image/*" hidden onchange={pickPageBg} />
					</div>
					<p class="faint small hint">{t('Behind your whole profile when friends open it, like the background in Settings.')}</p>
					{#if pageBgNote}<p class="small hint">{pageBgNote}</p>{/if}
					{#if pageBgShown}
						<div class="sub-field">
							<span class="faint small">{t('Darken')} ({nameDraft.pageBg?.dim ?? 45}%)</span>
							<input type="range" min="0" max={PAGE_BG_DIM_MOST} step="5" value={nameDraft.pageBg?.dim ?? 45} aria-label="Darken the page background" oninput={(e) => setPageBg({ dim: Number(e.currentTarget.value) })} />
						</div>
						<div class="sub-field">
							<span class="faint small">{t('Blur')} ({nameDraft.pageBg?.blur ?? 0})</span>
							<input type="range" min="0" max={PAGE_BG_BLUR_MOST} step="1" value={nameDraft.pageBg?.blur ?? 0} aria-label="Blur the page background" oninput={(e) => setPageBg({ blur: Number(e.currentTarget.value) })} />
						</div>
						<div class="sub-field">
							<span class="faint small">{t('Zoom & position')}</span>
							<PictureAdjust src={pageBgShown} fit={nameDraft.pageBg?.fit ?? { ...DEFAULT_FIT }} aspect={16 / 9} width={300} onchange={(fit) => setPageBg({ fit })} />
						</div>
					{/if}
				</section>
				<section class="edit-section">
					<span class="label">{t('Try my look')}</span>
					<label class="look-share">
						<input type="checkbox" checked={lookShared} onchange={(e) => setLookShared(e.currentTarget.checked)} />
						<span>{t('Let friends try my look')}</span>
					</label>
					<p class="faint small hint">{t('Friends can put on your theme, colors, background and logo for a while from your profile.')}</p>
				</section>
				{/if}

				{#if editTab === 'song'}
				<section class="edit-section song-section">
					<div class="song-section-head">
						<span class="label">{t('Profile theme song')}</span>
						<p class="faint small">{t('Plays when friends open your profile.')}</p>
					</div>
					{#if nameDraft.profileSong}
						{@const ps = nameDraft.profileSong}
						{@const pkey = ps.youtubeId ?? ps.previewUrl ?? ''}
						<div class="song-now">
							{#if ps.art}<img src={ps.art} alt="" class="song-now-art" />{/if}
							<div class="song-now-words">
								<strong>{ps.title}</strong>
								<span>{ps.artist}</span>
							</div>
							<button type="button" class="pill-btn" onclick={() => toggleSongPreview(ps)}>
								{#if songPreviewLoading === pkey}
									{t('Loading…')}
								{:else if songPreviewKey === pkey}
									<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
									{t('Stop')}
								{:else}
									<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M7 4.8c0-1 1.1-1.6 1.9-1.1l10.6 7.2c.8.5.8 1.7 0 2.2L8.9 20.3c-.8.5-1.9-.1-1.9-1.1V4.8Z" /></svg>
									{t('Preview')}
								{/if}
							</button>
							<button type="button" class="pill-btn" onclick={() => { stopSongPreview(); deleteCachedSong(ps.youtubeId); nameDraft = { ...nameDraft, profileSong: undefined }; }}>{t('Remove')}</button>
						</div>

						<div class="song-looks" role="radiogroup" aria-label="Player look">
							{#each SONG_PLAYER_STYLES as st (st.id)}
								{@const on = (ps.style ?? 'catasong') === st.id}
								<button
									type="button"
									class="look-card"
									class:on
									role="radio"
									aria-checked={on}
									onclick={() => {
										if (!nameDraft.profileSong) return;
										nameDraft = { ...nameDraft, profileSong: { ...nameDraft.profileSong, style: st.id as SongPlayerStyle } };
									}}
								>
									<span class="look-stage" aria-hidden="true">
										<span class="look-mini look-{st.id}">
											<ProfileSongPlayer song={{ ...ps, style: st.id as SongPlayerStyle, size: 'normal' }} preview />
										</span>
									</span>
									<span class="look-name">{st.label}</span>
								</button>
							{/each}
						</div>

						<div class="song-layout">
							<div class="layout-group">
								<span class="layout-name">{t('Player color')}</span>
								<div class="player-color">
									<input
										type="color"
										value={ps.color ?? (typeof page.data.accent === 'string' ? page.data.accent : '#e994c2')}
										aria-label="The player's color"
										oninput={(e) => {
											if (!nameDraft.profileSong) return;
											nameDraft = { ...nameDraft, profileSong: { ...nameDraft.profileSong, color: e.currentTarget.value } };
										}}
									/>
									{#if ps.color}
										<button type="button" class="link" onclick={() => { if (nameDraft.profileSong) nameDraft = { ...nameDraft, profileSong: { ...nameDraft.profileSong, color: undefined } }; }}>{t('Use the theme color')}</button>
									{:else}
										<span class="faint small">{t('The theme color')}</span>
									{/if}
								</div>
							</div>
							<div class="layout-group">
								<span class="layout-name">{t('Size')}</span>
								<div class="segmented" role="radiogroup" aria-label="Player size">
									{#each SONG_PLAYER_SIZES as sz (sz.id)}
										{@const on = (ps.size ?? 'normal') === sz.id}
										<button
											type="button"
											class:on
											role="radio"
											aria-checked={on}
											onclick={() => {
												if (!nameDraft.profileSong) return;
												nameDraft = { ...nameDraft, profileSong: { ...nameDraft.profileSong, size: sz.id as SongPlayerSize } };
											}}
										>{sz.label}</button>
									{/each}
								</div>
							</div>
							<div class="layout-group">
								<span class="layout-name">{t('Starts at')}</span>
								<div class="start-at">
									<input
										type="text"
										inputmode="numeric"
										class="start-input"
										value={clock(ps.start ?? 0)}
										aria-label="Where in the video the song starts"
										onchange={(e) => setSongStart(e.currentTarget.value)}
										onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setSongStart(e.currentTarget.value); } }}
									/>
									<span class="faint small">{t('minutes:seconds into the video')}</span>
								</div>
							</div>
							<div class="layout-group">
								<span class="layout-name">{t('Place')}</span>
								<!-- Back beside the name, where a new player starts (owner, 2026-12-11). -->
								<div class="place-row">
									<button type="button" class="btn" disabled={typeof ps.x !== 'number' && (ps.pos ?? 'right') === 'right'} onclick={resetSongSpot}>{t('Reset to default')}</button>
								</div>
							</div>
						</div>
					{/if}
					<div class="song-search-bar">
						<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
						<input
							type="search"
							bind:value={songQuery}
							placeholder={t('Search for a song or artist')}
							onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchSongs(); } }}
						/>
						<button type="button" class="pill-btn primary" disabled={songSearching || songQuery.trim().length < 2} onclick={() => void searchSongs()}>
							{songSearching ? 'Searching…' : 'Search'}
						</button>
					</div>
					{#if songResults.length}
						<ul class="song-results">
							{#each songResults as s (s.youtubeId ?? s.previewUrl ?? s.title)}
								{@const skey = s.youtubeId ?? s.previewUrl ?? ''}
								{@const isPlaying = songPreviewKey === skey}
								{@const tooLong = (clockSeconds(s.length ?? '') ?? 0) > SONG_MAX_SECONDS}
								<li class:playing={isPlaying}>
									<button type="button" class="song-thumb-btn" title={isPlaying ? 'Stop preview' : 'Preview song'} onclick={() => void toggleSongPreview(s)}>
										{#if s.art}<img src={s.art} alt="" class="song-thumb" />{/if}
										<span class="thumb-overlay" class:visible={isPlaying}>
											{#if songPreviewLoading === skey}…{:else if isPlaying}❚❚{:else}▶{/if}
										</span>
									</button>
									<div class="song-info">
										<strong data-no-translate>{s.title}</strong>
										<span class="faint small">{s.artist}{#if s.length}{' · '}{s.length}{/if}</span>
									</div>
									{#if tooLong}
										<span class="too-long faint small" title={t('Theme songs can be up to 10 minutes long.')}>{t('Over 10 min')}</span>
									{:else}
									<button type="button" class="use-song-btn" onclick={() => {
										stopSongPreview();
										const oldId = nameDraft.profileSong?.youtubeId;
										if (oldId && oldId !== s.youtubeId) deleteCachedSong(oldId);
										nameDraft = {
											...nameDraft,
											profileSong: {
												title: s.title,
												artist: s.artist,
												youtubeId: s.youtubeId,
												art: s.art,
												style: nameDraft.profileSong?.style ?? 'catasong',
												size: nameDraft.profileSong?.size,
												pos: nameDraft.profileSong?.pos,
												x: nameDraft.profileSong?.x,
												y: nameDraft.profileSong?.y
											}
										};
										if (s.youtubeId) void fetch(`/api/profile-song/cache/${encodeURIComponent(s.youtubeId)}?mine=1`, { method: 'POST' }).catch(() => {});
										// The real square album cover when there is one, so friends see that, not a cropped video frame.
										void coverFor(s.title, s.artist).then((cover) => {
											if (cover && nameDraft.profileSong?.title === s.title) nameDraft = { ...nameDraft, profileSong: { ...nameDraft.profileSong, art: cover } };
										});
										songResults = [];
									}}>
										Use
									</button>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
				</section>
				{/if}
			</div>

			{#if editTab === 'name'}
			<section class="edit-section">
				<span class="label">{t('Name style')}</span>
				<div class="fonts" role="radiogroup" aria-label="Font">
					{#each FONTS as font (font.id)}
						<button
							type="button"
							class="font"
							class:on={nameDraft.font === font.id}
							role="radio"
							aria-checked={nameDraft.font === font.id}
							onclick={() => (nameDraft = { ...nameDraft, font: font.id })}
						>
							<StyledName name={person.name} look={{ ...nameDraft, font: font.id }} />
							<span class="faint font-label">{font.label}</span>
						</button>
					{/each}
				</div>
				<div class="effects" role="radiogroup" aria-label="Look">
					<button type="button" class="size-pill" class:on={!nameDraft.colors.length} onclick={() => (nameDraft = { ...nameDraft, effect: 'solid', colors: [], glow: undefined, shimmer: undefined, shimmerSpeed: undefined })}>{t('Plain')}</button>
					<button type="button" class="size-pill" class:on={nameDraft.colors.length > 0 && nameDraft.effect !== 'gradient'} onclick={() => setEffect('solid')}>{t('One color')}</button>
					<button type="button" class="size-pill" class:on={nameDraft.effect === 'gradient'} onclick={() => setEffect('gradient')}>{t('Gradient')}</button>
				</div>
				<!-- On top of a color or a gradient, together or not. -->
				<div class="effects extras">
					<label class="extra">
						<input type="checkbox" checked={Boolean(nameDraft.glow)} onchange={(e) => { if (!nameDraft.colors.length) setEffect('solid'); nameDraft = { ...nameDraft, glow: e.currentTarget.checked }; }} />
						{t('Glow')}
					</label>
					<label class="extra">
						<input type="checkbox" checked={Boolean(nameDraft.shimmer)} onchange={(e) => { if (!nameDraft.colors.length) setEffect('solid'); nameDraft = { ...nameDraft, shimmer: e.currentTarget.checked }; }} />
						{t('Shimmer')}
					</label>
					{#if nameDraft.shimmer}
						<label class="extra shimmer-speed">
							<span class="faint">{t('Speed')}</span>
							<input
								type="range"
								min={SHIMMER_SPEED_MIN}
								max={SHIMMER_SPEED_MAX}
								step="0.25"
								value={nameDraft.shimmerSpeed ?? 1}
								aria-label={t('Shimmer speed')}
								oninput={(e) => {
									const v = Number(e.currentTarget.value);
									nameDraft = { ...nameDraft, shimmerSpeed: v === 1 ? undefined : v };
								}}
							/>
							<span class="shimmer-speed-val">{nameDraft.shimmerSpeed ?? 1}×</span>
						</label>
					{/if}
				</div>
				{#if nameDraft.colors.length}
					<div class="color">
						<input type="color" aria-label="First color" value={nameDraft.colors[0]} oninput={(e) => setNameColor(0, e.currentTarget.value)} />
						{#if nameDraft.effect === 'gradient'}
							<input type="color" aria-label="Second color" value={nameDraft.colors[1] ?? nameDraft.colors[0]} oninput={(e) => setNameColor(1, e.currentTarget.value)} />
							<span class="swatches">
								{#each GRADIENTS as pair (pair.join())}
									<button
										type="button"
										class="swatch"
										style:background-image="linear-gradient(90deg, {pair[0]}, {pair[1]})"
										aria-label="Gradient {pair[0]} to {pair[1]}"
										onclick={() => (nameDraft = { ...nameDraft, colors: [...pair] })}
									></button>
								{/each}
							</span>
						{/if}
					</div>
				{/if}
			</section>
			{/if}

			{#if editTab === 'favorites'}
			<section class="edit-section">
				<span class="label">{t('Favorites')} ({favorites.length}/8)</span>
				<ul class="picked">
					{#each favorites as item (item.key)}
						<li>
							{#if item.poster}<img src={item.poster} alt="" />{/if}
							<span data-no-translate>{item.title} <span class="faint">{item.year}</span></span>
							<button type="button" class="link" onclick={() => (favorites = favorites.filter((one) => one.key !== item.key))}>{t('Remove')}</button>
						</li>
					{/each}
				</ul>
				{#if favorites.length < 8}
					<input type="search" value={search} oninput={(e) => lookFor(e.currentTarget.value)} placeholder={t('Find a film or show to add')} aria-label="Find a favorite" />
					{#if found.length}
						<ul class="found">
							{#each found as item (item.key)}
								<li><button type="button" class="link plain" onclick={() => addFavorite(item)}>{item.title} <span class="faint">{item.year}</span></button></li>
							{/each}
						</ul>
					{/if}
				{/if}
			</section>
			{/if}

		</form>
	{/if}
	</div>
	{#if !editing && person.bio}
		<p class="bio">{person.bio}</p>
	{/if}

	{#if note}<p class="msg">{note}</p>{/if}

	{#if !person.hidden}
		<!-- Four tiles: the number, a small picture, and a bar for its share of everything watched. -->
		<ul class="counts">
			<li>
				<div class="count-top">
					<strong class="tabular">{person.counts.total}</strong>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
				</div>
				<span>{t('watched')}</span>
				<div class="count-bar"><i style="width: {person.counts.total ? 100 : 0}%"></i></div>
			</li>
			<li>
				<div class="count-top">
					<strong class="tabular">{person.counts.films}</strong>
					<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>
				</div>
				<span>{t('films')}{#if person.counts.total}{` · ${shareOf(person.counts.films)}%`}{/if}</span>
				<div class="count-bar"><i style="width: {shareOf(person.counts.films)}%"></i></div>
			</li>
			<li>
				<div class="count-top">
					<strong class="tabular">{person.counts.shows}</strong>
					<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M8 21h8M9 2l3 4 3-4" /></svg>
				</div>
				<span>{t('shows')}{#if person.counts.total}{` · ${shareOf(person.counts.shows)}%`}{/if}</span>
				<div class="count-bar"><i style="width: {shareOf(person.counts.shows)}%"></i></div>
			</li>
			<li>
				<div class="count-top">
					<strong class="tabular">{person.counts.rated}</strong>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" /></svg>
				</div>
				<span>{t('rated')}{#if stats?.avg != null}{` · ${t('avg')} ${stats.avg.toFixed(1)}`}{/if}</span>
				<div class="count-bar"><i style="width: {shareOf(person.counts.rated)}%"></i></div>
			</li>
		</ul>
		<!-- Under them: the last 12 months, the genre watched most and the favorite decade. -->
		{#if stats}
			<ul class="counts more" class:no-genre={!stats.genre} class:no-decade={!stats.decade}>
				<li class="months-tile">
					<div>
						<strong class="tabular">{stats.months[11]}</strong>
						<span>{t('watched this month')}</span>
					</div>
					<div class="month-bars" aria-label={t('Watched in each of the last 12 months')}>
						{#each stats.months as n, i (i)}
							<i class:now={i === 11} style="height: {n ? Math.max(8, Math.round((n / statMost) * 100)) : 4}%" title="{statMonths[i]}: {n}"></i>
						{/each}
					</div>
				</li>
				{#if stats.genre}<li><strong>{stats.genre}</strong><span>{t('top genre')}</span></li>{/if}
				{#if stats.decade}<li><strong class="tabular">{stats.decade}</strong><span>{t('favorite decade')}</span></li>{/if}
			</ul>
		{/if}
	{/if}

	{#if person.favorites.length}
		<section>
			<h2 class="shelf-title">{t('Favorites')}</h2>
			<TitleShelf items={person.favorites} rows={1} onadded={added} />
		</section>
	{/if}

	{#if person.top.length}
		<section>
			<div class="top-head">
				<h2 class="shelf-title">{t('Highest rated')}</h2>
				<div class="kinds" role="tablist">
					{#each TOP_KINDS as one (one.kind)}
						<button type="button" role="tab" aria-selected={topKind === one.kind} class:on={topKind === one.kind} onclick={() => pickTop(one.kind)}>{t(one.label)}</button>
					{/each}
				</div>
			</div>
			{#if topShown?.length}
				{#key topKind}<TitleShelf items={topShown} rows={2} hasMore={topCanAsk} onmore={moreTop} onadded={added} />{/key}
			{:else if topShown || !topLoading}
				<p class="faint top-none">{t('Nothing rated here yet.')}</p>
			{:else}
				<p class="faint top-none">…</p>
			{/if}
		</section>
	{/if}

	{#if lists.length}
		<section>
			<h2 class="shelf-title">{t('Lists')}</h2>
			<ul class="list-cards">
				{#each allLists ? lists : lists.slice(0, LISTS_AT_FIRST) as list (list.id)}
					<li><ListCard {list} href={person.me ? `/lists/${list.id}` : `/friends/${person.id}/lists/${list.id}`} /></li>
				{/each}
			</ul>
			{#if lists.length > LISTS_AT_FIRST && !allLists}
				<button type="button" class="btn lists-more" onclick={() => (allLists = true)}>{t('Show all lists')}</button>
			{/if}
		</section>
	{/if}

	{#if person.recent.length}
		<section>
			<h2 class="shelf-title">{t('Watched lately')}</h2>
			<TitleShelf items={person.recent} rows={2} when onadded={added} />
		</section>
	{/if}

	{#if person.watched?.length}
		<section>
			<h2 class="shelf-title">{t('Watched')}</h2>
			<TitleShelf items={person.watched} rows={2} onadded={added} />
		</section>
	{/if}

	{#if person.hidden}
		<p class="faint">{person.name} {t('keeps their profile private.')}</p>
	{:else if !person.top.length && !person.recent.length && !person.favorites.length && !person.watched?.length && !lists.length}
		<p class="faint">{person.me ? t("Rate what you've watched and it shows here.") : t('Nothing to show yet.')}</p>
	{/if}

	{#if !person.me && theirFriends?.filter((one) => !one.me).length}
		<section>
			<h2 class="label">{t('Their friends')}</h2>
			<ul class="people">
				{#each theirFriends.filter((one) => !one.me) as other (other.id)}
					<li>
						<Avatar id={other.id} name={other.name} rev={other.avatar} size={36} />
						{#if other.friend}
							<a href="/friends/{other.id}">{other.name}</a>
						{:else}
							<span>{other.name}</span>
							{#if other.requested}
								<span class="faint small">{t('Asked')}</span>
							{:else}
								<button
									type="button"
									class="add-person"
									title={other.asked ? t('Accept friend request') : t('Add friend')}
									aria-label={other.asked ? `${t('Accept friend request')}: ${other.name}` : `${t('Add friend')}: ${other.name}`}
									onclick={() => ask(other)}
								>{other.asked ? '✓' : '+'}</button>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</article>

<style>
	.list-cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
		gap: 14px;
	}
	.lists-more {
		margin-top: 12px;
	}

	.profile {
		display: flex;
		flex-direction: column;
		gap: 22px;
		padding-bottom: 40px;
	}

	header {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 0 22px 22px;
		border: 1px solid var(--rule);
		border-radius: calc(var(--radius) + 4px);
		background: var(--surface);
		overflow: visible;
		isolation: isolate;
	}

	/* When a banner picture is set, it fills the ENTIRE profile header card behind the avatar, text, and glass buttons! */
	header.has-banner {
		padding-top: 96px;
		background: transparent;
	}
	header.has-banner[data-size='compact'] { padding-top: 42px; }
	header.has-banner[data-size='large'] { padding-top: 168px; }
	header.has-banner[data-size='tall'] { padding-top: 248px; }
	header > :not(.band) { position: relative; z-index: 2; }
	/* Crisp readability over full-bleed banners without breaking StyledName gradient/glow text.
	 * NEVER set text-shadow on .names or h1: Chromium paints inherited text-shadow in solid black
	 * over -webkit-background-clip: text; color: transparent gradients. Use filter: drop-shadow on h1 instead. */
	header.has-banner .names { color: #f4f5f8; }
	header.has-banner .names h1 { filter: drop-shadow(0 2px 6px rgb(0 0 0 / 88%)); }
	header.has-banner .names p { text-shadow: 0 1px 6px rgb(0 0 0 / 90%); }
	header.has-banner .names .faint { color: rgb(242 244 248 / 90%); }
	header.has-banner .names .link { color: #ffffff; }

	/* A strip of their color across the top, or a full-bleed transparent background banner behind the card. */
	.band {
		position: relative;
		height: 105px;
		margin: 0 -22px -56px;
		border-radius: calc(var(--radius) + 3px) calc(var(--radius) + 3px) 0 0;
		background: linear-gradient(120deg, var(--profile), color-mix(in srgb, var(--profile) 35%, var(--surface)));
		transition: height 0.2s ease;
	}

	/* Without the fade toward the right (owner, 2026-12-10). */
	.band.flat { background: var(--profile); }

	.band[data-size='compact'] { height: 78px; }
	.band[data-size='large'] { height: 165px; }
	.band[data-size='tall'] { height: 240px; }

	.band.picture {
		position: absolute;
		inset: 0;
		height: auto;
		margin: 0;
		z-index: 0;
		border-radius: calc(var(--radius) + 3px);
		background-color: var(--profile);
		overflow: hidden;
	}

	/* Their color behind the whole header, as a picture would be. */
	.band.fill {
		position: absolute;
		inset: 0;
		height: auto;
		margin: 0;
		z-index: 0;
		border-radius: calc(var(--radius) + 3px);
		overflow: hidden;
	}
	.band.fill::after {
		content: '';
		position: absolute;
		inset: 0;
		background: color-mix(in srgb, #0b0d11 calc(var(--banner-dim, 0.45) * 70%), transparent);
	}

	.band-img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.band.picture::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(
			to top,
			color-mix(in srgb, #0b0d11 calc(52% + var(--banner-dim, 0.45) * 48%), transparent) 0%,
			color-mix(in srgb, #0b0d11 calc(30% + var(--banner-dim, 0.45) * 52%), transparent) 52%,
			color-mix(in srgb, #0b0d11 calc(var(--banner-dim, 0.45) * 35%), transparent) 100%
		);
	}

	.action-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.chat-group {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.pill-btn {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: 36px;
		padding: 0 15px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);
		background: color-mix(in srgb, var(--surface) 74%, transparent);
		backdrop-filter: blur(12px);
		color: var(--ink);
		font: 600 var(--text-sm)/1 var(--body);
		text-decoration: none;
		cursor: pointer;
		transition: transform 0.12s ease, background 0.14s ease, border-color 0.14s ease;
	}
	.pill-btn:hover:not(:disabled) {
		background: color-mix(in srgb, var(--surface) 92%, var(--accent) 8%);
		border-color: color-mix(in srgb, var(--accent) 60%, var(--rule));
		transform: translateY(-1px);
	}
	.pill-btn.primary {
		background: var(--accent);
		color: var(--accent-ink);
		border-color: transparent;
	}
	.pill-btn.primary:hover:not(:disabled) {
		filter: brightness(1.06);
		background: var(--accent);
	}
	.pill-btn.icon-only {
		width: 36px;
		padding: 0;
		justify-content: center;
	}
	.more-wrap { position: relative; margin-left: auto; }
	.more-menu {
		position: absolute;
		right: 0;
		top: calc(100% + 6px);
		min-width: 165px;
		padding: 5px;
		border-radius: 12px;
		background: var(--surface);
		border: 1px solid var(--rule);
		box-shadow: 0 12px 28px rgb(0 0 0 / 45%);
		display: flex;
		flex-direction: column;
		gap: 2px;
		z-index: 40;
	}
	.more-menu button {
		text-align: left;
		padding: 8px 12px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--ink);
		font: 500 var(--text-sm)/1.2 var(--body);
		cursor: pointer;
	}
	.more-menu button:hover { background: var(--paper); }
	.more-menu button.danger { color: var(--danger); }
	.more-menu button.danger:hover { background: color-mix(in srgb, var(--danger) 12%, transparent); }
	.more-menu { min-width: 240px; }
	.more-menu button.check-item { display: flex; align-items: center; gap: 9px; }
	.check-box {
		flex: none;
		width: 16px;
		height: 16px;
		border-radius: 4px;
		border: 1.5px solid var(--rule);
		display: grid;
		place-items: center;
		color: var(--accent-ink, #fff);
	}
	.check-item[aria-checked='true'] .check-box { background: var(--accent); border-color: var(--accent); }

	.yt-hidden {
		position: fixed;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
		border: 0;
		left: -9999px;
		top: -9999px;
	}

	/*
	 * Where the profile song player sits in the header (Edit profile → Position). Right: beside the
	 * name. Left and Center: on a line of its own under the picture, keeping its own width (both used
	 * to stretch across the whole line, so they looked the same).
	 */
	.song-slot {
		position: relative;
		display: flex;
		min-width: 0;
		max-width: 100%;
	}
	.who { position: relative; }
	/* Editing: a cover over the player to pick it up by, with a small tag saying so. */
	.song-grab {
		position: absolute;
		inset: -6px;
		z-index: 5;
		border: 2px dashed color-mix(in srgb, var(--accent) 70%, transparent);
		border-radius: 14px;
		background: transparent;
		cursor: grab;
		touch-action: none;
		padding: 0;
	}
	.song-grab:hover { background: color-mix(in srgb, var(--accent) 8%, transparent); }
	.song-slot.dragging { z-index: 20; opacity: 0.85; }
	.song-slot.dragging .song-grab { cursor: grabbing; }
	.song-grab-tag {
		position: absolute;
		top: -12px;
		left: 50%;
		transform: translateX(-50%);
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 9px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font: 700 var(--text-2xs)/1 var(--body);
		white-space: nowrap;
	}
	/* Put anywhere on the header (dragged while editing): over everything in it but the buttons. */
	.song-slot.free {
		position: absolute;
		z-index: 6;
		margin: 0;
	}
	header.song-moving { z-index: 30; }
	header.song-moving::after {
		content: '';
		position: absolute;
		inset: -24px -24px auto;
		height: calc(100% + 24px);
		border: 2px dashed color-mix(in srgb, var(--accent) 35%, transparent);
		border-radius: calc(var(--radius) + 16px);
		pointer-events: none;
		z-index: 5;
	}
	header > .song-guide {
		position: absolute;
		top: -24px;
		bottom: 0;
		left: 50%;
		width: 0;
		border-left: 2px dashed var(--accent);
		pointer-events: none;
		z-index: 5;
	}
	.place-row { margin-top: 2px; display: flex; }
	.song-slot.pos-right { margin-left: auto; justify-content: flex-end; }
	.song-slot.pos-left,
	.song-slot.pos-center { flex-basis: 100%; }
	.song-slot.pos-left { justify-content: flex-start; }
	.song-slot.pos-center { justify-content: center; }
	@media (max-width: 780px) {
		.song-slot.pos-left,
		.song-slot.pos-center,
		.song-slot.pos-right { flex-basis: 100%; margin-left: 0; justify-content: center; }
	}

	.song-section { grid-column: 1 / -1; }
	.song-section-head p { margin: 4px 0 0; }
	/* Edit profile → Profile theme song: the song, its player's look, size and place. */
	.song-now {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 12px;
		padding: 10px 12px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--accent) 8%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--rule));
	}
	.song-now-art { width: 46px; height: 46px; border-radius: 8px; object-fit: cover; flex-shrink: 0; }
	.song-now-words { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
	.song-now-words strong { font-size: var(--text-md); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.song-now-words span { font-size: var(--text-xs); color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.song-now .pill-btn { display: inline-flex; align-items: center; gap: 6px; }
	.song-looks {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 10px;
		margin-top: 14px;
	}
	.look-card {
		display: flex;
		flex-direction: column;
		gap: 0;
		padding: 0;
		border-radius: 12px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
		cursor: pointer;
		overflow: hidden;
		text-align: left;
		transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
	}
	.look-card:hover { border-color: color-mix(in srgb, var(--accent) 55%, var(--rule)); transform: translateY(-1px); }
	.look-card.on {
		border-color: var(--accent);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 35%, transparent);
		color: var(--ink);
	}
	/* The real player, shrunk: the same thing friends will see. */
	.look-stage {
		height: 126px;
		display: grid;
		place-items: center;
		overflow: hidden;
		background: var(--paper);
		border-bottom: 1px solid var(--rule);
	}
	.look-mini { display: block; zoom: 0.4; }
	.look-mini.look-vinyl { padding-bottom: 8px; }
	.look-mini.look-cassette { width: 380px; }
	.look-mini.look-minimal { zoom: 0.5; }
	.look-mini.look-ipod { zoom: 0.32; }
	.look-name { padding: 8px 12px; font-size: var(--text-sm); font-weight: 600; }
	.look-card.on .look-name::after {
		content: '';
		display: inline-block;
		width: 7px;
		height: 7px;
		margin-left: 8px;
		border-radius: 50%;
		background: var(--accent);
		vertical-align: middle;
	}
	.song-layout {
		display: flex;
		flex-wrap: wrap;
		gap: 14px 24px;
		margin-top: 14px;
	}
	.layout-group { display: flex; flex-direction: column; gap: 6px; }
	.start-at { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
	.start-input {
		width: 5.5em;
		padding: 6px 10px;
		border-radius: 8px;
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	.too-long { white-space: nowrap; padding: 0 6px; }
	.layout-name { font-size: var(--text-xs); font-weight: 600; color: var(--ink-soft); }
	.segmented {
		display: inline-flex;
		padding: 3px;
		gap: 2px;
		border-radius: 10px;
		background: var(--sunk);
		border: 1px solid var(--rule);
	}
	.segmented button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		border: 0;
		border-radius: 7px;
		padding: 6px 12px;
		background: transparent;
		color: var(--ink-soft);
		font: 600 var(--text-xs)/1 var(--body);
		cursor: pointer;
	}
	.segmented button:hover { color: var(--ink); }
	.segmented button.on {
		background: var(--surface);
		color: var(--ink);
		box-shadow: 0 1px 3px rgb(0 0 0 / 18%);
	}
	/* A tiny header: picture, name, and where the player goes. */
	.song-search-bar {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 12px;
		padding: 5px 6px 5px 14px;
		border-radius: 999px;
		background: var(--paper);
		border: 1px solid var(--rule);
	}
	.song-search-bar svg { color: var(--ink-soft); flex-shrink: 0; }
	.song-search-bar input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--ink);
		font-size: var(--text-md);
		outline: none;
	}
	.song-results {
		list-style: none;
		margin: 12px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-height: 320px;
		overflow-y: auto;
	}
	.song-results li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 7px 10px 7px 7px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--paper) 75%, transparent);
		border: 1px solid transparent;
		transition: border-color 0.14s ease, background 0.14s ease;
	}
	.song-results li:hover, .song-results li.playing {
		background: var(--paper);
		border-color: var(--rule);
	}
	.song-results li.playing {
		border-color: color-mix(in srgb, var(--accent) 55%, var(--rule));
	}
	.song-thumb-btn {
		position: relative;
		width: 88px;
		height: 50px;
		padding: 0;
		border: 0;
		border-radius: 7px;
		overflow: hidden;
		background: var(--surface);
		cursor: pointer;
		flex-shrink: 0;
	}
	.song-thumb {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.thumb-overlay {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: rgb(0 0 0 / 52%);
		color: #fff;
		font-size: var(--text-md);
		opacity: 0;
		transition: opacity 0.14s ease;
	}
	.song-thumb-btn:hover .thumb-overlay, .thumb-overlay.visible { opacity: 1; }
	.song-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
	.song-info strong { font-size: var(--text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.song-info span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.use-song-btn {
		height: 32px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		font: 500 var(--text-sm)/1 var(--body);
		cursor: pointer;
		flex-shrink: 0;
		transition: border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
	}
	.use-song-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, var(--surface));
	}
	.hint {
		margin-top: 6px;
	}

	/* Edit profile → Name style: each font's sample in that font. */
	.fonts {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 8px;
		margin-bottom: 10px;
	}

	.font {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		min-width: 0;
		padding: 8px 10px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		background: var(--surface-2);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-lg);
		text-align: left;
		cursor: pointer;
		overflow: hidden;
	}

	.font:hover {
		border-color: var(--rule-firm);
	}

	.font.on {
		border-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.font-label {
		font-size: var(--text-2xs);
	}

	.extra {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: flex-start;
		cursor: pointer;
	}

	.shimmer-speed {
		margin-left: 6px;
		font-size: var(--text-sm);
	}

	.shimmer-speed input[type='range'] {
		width: 96px;
		accent-color: var(--accent);
		cursor: pointer;
	}

	.shimmer-speed-val {
		min-width: 2.6em;
		font-variant-numeric: tabular-nums;
		color: var(--ink-soft);
	}

	.effects {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 10px;
	}

	.swatches {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.swatch {
		width: 28px;
		height: 28px;
		padding: 0;
		border: 1px solid var(--rule);
		border-radius: 50%;
		cursor: pointer;
	}

	.swatch:hover {
		border-color: var(--ink);
	}

	.who {
		display: flex;
		align-items: flex-end;
		gap: 18px;
		flex-wrap: wrap;
	}
	/*
	 * The picture, name and friend code together: the player stays out of it. Only drawn as a box over
	 * a picture or a full color, and kept snug there (owner, 2026-12-10: on a plain profile it looked
	 * bad, and over a picture a big box overpowered it).
	 */
	.id-box {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 18px;
		min-width: 0;
		max-width: 100%;
	}
	header.has-banner .id-box {
		align-items: center;
		gap: 14px;
		padding: 8px 16px 8px 8px;
		border-radius: 999px 18px 18px 999px;
		background: rgb(10 12 16 / 30%);
		backdrop-filter: blur(6px);
	}
	header.has-banner .id-box .names {
		padding-top: 0;
		padding-bottom: 0;
		align-self: center;
	}
	@media (max-width: 560px) {
		header.has-banner .id-box { border-radius: 18px; }
	}

	/* What sits behind the name (Edit profile → Background): blur is the usual one above. */
	header.has-banner .id-box[data-panel='glass'] {
		background: rgb(255 255 255 / 14%);
		backdrop-filter: blur(16px) saturate(1.5);
		box-shadow: inset 0 0 0 1px rgb(255 255 255 / 24%), 0 8px 24px rgb(0 0 0 / 25%);
	}
	header.has-banner .id-box[data-panel='dark'] {
		background: rgb(8 9 12 / 72%);
		backdrop-filter: blur(4px);
	}
	header.has-banner .id-box[data-panel='solid'] {
		background: var(--surface);
		backdrop-filter: none;
		box-shadow: 0 10px 28px rgb(0 0 0 / 35%);
	}
	header.has-banner .id-box[data-panel='tint'] {
		background: linear-gradient(100deg, color-mix(in srgb, var(--panel-color, var(--accent)) 62%, rgb(10 12 16 / 55%)), color-mix(in srgb, var(--panel-color, var(--accent)) 18%, rgb(10 12 16 / 35%)));
		backdrop-filter: blur(8px);
	}
	header.has-banner .id-box[data-panel='outline'] {
		background: transparent;
		backdrop-filter: none;
		box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--panel-color, var(--accent)) 85%, white);
	}
	header.has-banner .id-box[data-panel='none'] {
		background: transparent;
		backdrop-filter: none;
	}
	header.has-banner .id-box:is([data-panel='outline'], [data-panel='none']) .names {
		text-shadow: 0 1px 3px rgb(0 0 0 / 85%), 0 0 14px rgb(0 0 0 / 55%);
	}

	/* Its shape: round by the picture is the usual one above. */
	header.has-banner .id-box[data-shape='rounded'] { border-radius: 18px; }
	header.has-banner .id-box[data-shape='pill'] { border-radius: 999px; padding-right: 26px; }
	header.has-banner .id-box[data-shape='square'] { border-radius: 0; }
	header.has-banner .id-box[data-shape='leaf'] { border-radius: 36px 4px 36px 4px; }
	header.has-banner .id-box[data-shape='slant'] {
		border-radius: 0;
		padding-right: 40px;
		clip-path: polygon(0 0, 100% 0, calc(100% - 26px) 100%, 0 100%);
	}
	header.has-banner .id-box[data-shape='bubble'] {
		position: relative;
		border-radius: 26px;
		overflow: visible;
	}
	header.has-banner .id-box[data-shape='bubble']::after {
		content: '';
		position: absolute;
		left: 36px;
		bottom: -13px;
		width: 22px;
		height: 14px;
		background: inherit;
		backdrop-filter: inherit;
		clip-path: polygon(0 0, 100% 0, 10% 100%);
	}
	header.has-banner .id-box[data-shape='bubble'][data-panel='outline']::after,
	header.has-banner .id-box[data-shape='bubble'][data-panel='none']::after { display: none; }

	.player-color { display: flex; align-items: center; gap: 10px; min-height: 32px; }
	.player-color input[type='color'] { width: 40px; height: 30px; padding: 0; border: 1px solid var(--rule); border-radius: 8px; background: none; cursor: pointer; }
	.sub-head {
		margin-top: 20px;
		padding-top: 14px;
		border-top: 1px solid var(--rule);
	}
	/* Edit profile's shape picker: a small sample of each. */
	.shape-options {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
		gap: 8px;
	}
	.shape-option {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 10px 6px 8px;
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
		cursor: pointer;
		font: 600 var(--text-2xs)/1.2 var(--body);
		text-align: center;
	}
	.shape-option.on { border-color: var(--accent); color: var(--ink); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 30%, transparent); }
	.shape-sample { display: block; width: 72px; height: 26px; position: relative; }
	.shape-sample i {
		position: absolute;
		inset: 0;
		background: color-mix(in srgb, var(--accent) 55%, var(--surface-2));
		border-radius: 999px 7px 7px 999px;
	}
	.shape-sample[data-shape='rounded'] i { border-radius: 7px; }
	.shape-sample[data-shape='pill'] i { border-radius: 999px; }
	.shape-sample[data-shape='square'] i { border-radius: 0; }
	.shape-sample[data-shape='leaf'] i { border-radius: 13px 2px 13px 2px; }
	.shape-sample[data-shape='slant'] i { border-radius: 0; clip-path: polygon(0 0, 100% 0, 82% 100%, 0 100%); }
	.shape-sample[data-shape='bubble'] i { border-radius: 10px; bottom: 5px; }
	.shape-sample[data-shape='bubble']::after {
		content: '';
		position: absolute;
		left: 12px;
		bottom: 0;
		width: 9px;
		height: 6px;
		background: color-mix(in srgb, var(--accent) 55%, var(--surface-2));
		clip-path: polygon(0 0, 100% 0, 10% 100%);
	}

	.who :global(.avatar) {
		border: 4px solid var(--surface);
		box-sizing: content-box;
	}

	.names {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		/* Below the band (it reaches 56 px down beside the picture): a name in the banner's own color
		   read as nothing on it. */
		padding-top: 62px;
		padding-bottom: 6px;
		align-self: flex-start;
	}

	/* Narrow: the names wrap under the picture, already clear of the band. */
	@media (max-width: 560px) {
		.names {
			padding-top: 0;
		}
	}

	h1 {
		margin: 0;
		font-size: 1.9rem;
	}

	p {
		margin: 0;
	}

	.now {
		font-size: var(--text-md);
	}

	.dot {
		display: inline-block;
		width: 8px;
		height: 8px;
		margin-right: 6px;
		border-radius: 50%;
		background: var(--good, #3c9);
	}

	/* Their friend code, to pass on to someone else. */
	.friend-code {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		font-size: var(--text-md);
	}
	.friend-code strong {
		letter-spacing: 0.08em;
	}

	.real-name {
		margin: -2px 0 2px;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.bio {
		font-size: var(--text-lg);
		white-space: pre-line;
	}

	/* What they've watched, as four small tiles. */
	.counts {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 10px;
	}

	.counts li {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 12px 16px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--rule);
	}

	.counts strong {
		font: 700 1.5rem/1.1 var(--display);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.counts span {
		font-size: var(--text-xs);
		color: var(--ink-soft);
	}

	.count-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
	}

	.count-top svg {
		flex: none;
		width: 18px;
		height: 18px;
		fill: none;
		stroke: var(--accent);
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* Its share of everything watched. */
	.count-bar {
		height: 4px;
		margin-top: 8px;
		border-radius: 2px;
		background: var(--rule);
		overflow: hidden;
	}

	.count-bar i {
		display: block;
		height: 100%;
		border-radius: 2px;
		background: var(--accent);
	}

	.counts.more {
		margin-top: 10px;
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
	}

	.counts.more.no-genre,
	.counts.more.no-decade {
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
	}

	.counts.more.no-genre.no-decade {
		grid-template-columns: minmax(0, 1fr);
	}

	.months-tile {
		flex-direction: row !important;
		align-items: flex-end;
		gap: 16px !important;
	}

	.months-tile > div:first-child {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: none;
	}

	.month-bars {
		flex: 1;
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 44px;
		min-width: 0;
	}

	.month-bars i {
		flex: 1;
		border-radius: 2px;
		background: var(--rule-firm);
	}

	.month-bars i.now {
		background: var(--accent);
	}

	@media (max-width: 560px) {
		.counts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.counts.more,
		.counts.more.no-genre,
		.counts.more.no-decade { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.months-tile { grid-column: 1 / -1; }
		.counts.more.no-genre li:last-child:not(.months-tile),
		.counts.more.no-decade li:last-child:not(.months-tile) { grid-column: 1 / -1; }
	}

	.shelf-title {
		margin: 0 0 10px;
		font-family: var(--display);
		font-size: var(--text-lg);
		font-weight: 600;
	}

	.top-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 14px;
		margin-bottom: 10px;
	}

	.top-head .shelf-title {
		margin: 0;
	}

	.kinds {
		display: flex;
		gap: 4px;
	}

	/* Plain words, the picked one lit in the accent color (as on Live TV). */
	.kinds button {
		padding: 5px 10px;
		border: 0;
		border-radius: 8px;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}

	.kinds button:hover {
		background: color-mix(in srgb, var(--ink) 7%, transparent);
		color: var(--ink);
	}

	.kinds button.on {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}

	/* In place of the posters when that kind has nothing rated. */
	.top-none {
		min-height: 3em;
		margin: 0;
	}

	.label {
		display: block;
		margin: 0 0 10px;
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.people {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 22px;
	}

	.people li {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.add-person {
		width: 24px;
		height: 24px;
		padding: 0;
		display: inline-grid;
		place-items: center;
		border: 1px solid var(--rule);
		border-radius: 50%;
		background: transparent;
		color: var(--ink-soft);
		font-size: var(--text-md);
		line-height: 1;
		cursor: pointer;
		transition: border-color 0.15s, color 0.15s, background 0.15s;
	}

	.add-person:hover {
		border-color: var(--accent);
		color: var(--accent);
		background: var(--accent-bg);
	}

	.edit {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 20px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}

	.edit-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--rule);
	}

	.edit-title {
		margin: 0 0 2px;
		font-family: var(--display);
		font-size: var(--text-xl);
		font-weight: 600;
	}

	.edit-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	/* Studio: the profile as friends see it, with the editor under it at full width. */
	.studio,
	.studio-preview { display: contents; }
	.studio.editing {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	.studio.editing .studio-preview {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
	}
	.edit-sub { margin: 0; }
	.studio-bio { margin: 0; }

	.look-share { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
	.edit-tabs {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
		padding: 4px;
		border-radius: 12px;
		background: var(--surface-2);
	}
	.edit-tabs button {
		flex: 1 1 auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 8px 12px;
		border: 0;
		border-radius: 9px;
		background: transparent;
		color: var(--ink-soft);
		font: 600 var(--text-sm)/1.1 var(--body);
		cursor: pointer;
		white-space: nowrap;
		transition: background 0.12s ease, color 0.12s ease;
	}
	.edit-tabs button:hover { color: var(--ink); background: color-mix(in srgb, var(--ink) 6%, transparent); }
	.edit-tabs button.on {
		background: var(--surface);
		color: var(--ink);
		box-shadow: 0 1px 3px rgb(0 0 0 / 25%), inset 0 -2px 0 var(--accent);
	}
	.tab-count { font-size: var(--text-2xs); color: var(--ink-faint); font-variant-numeric: tabular-nums; }

	.edit-panel { display: contents; }

	.edit-section {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: 10px;
		background: color-mix(in srgb, var(--surface-2) 55%, var(--surface));
	}

	.edit-section > .label {
		margin: 0 0 2px;
	}

	.bio-field,
	.sub-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 4px;
	}

	.sub-field.color {
		flex-direction: row;
		align-items: center;
		gap: 10px;
	}

	.banner-sizes {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.size-pill {
		padding: 6px 13px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		cursor: pointer;
		transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
	}

	.size-pill:hover {
		border-color: var(--accent);
		color: var(--ink);
	}

	.size-pill.on {
		background: var(--accent-bg);
		border-color: var(--accent);
		color: var(--accent);
		font-weight: 600;
	}

	.edit textarea {
		width: 100%;
		resize: vertical;
	}

	.color {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.color .label {
		margin: 0;
	}

	.color input {
		width: 48px;
		height: 32px;
		padding: 2px;
	}

	.picked,
	.found {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-bottom: 8px;
	}

	.picked li {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.picked img {
		width: 28px;
		aspect-ratio: 2 / 3;
		object-fit: cover;
		border-radius: 3px;
	}

	.found {
		margin-top: 6px;
	}

	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
		text-decoration: underline;
	}

	.link.plain {
		color: var(--ink);
		font-size: var(--text-md);
		text-decoration: none;
		text-align: left;
	}

	.link.plain:hover {
		color: var(--accent);
	}

	.small {
		font-size: var(--text-sm);
	}
</style>
