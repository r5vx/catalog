/*
 * Twitch's opening ads, without the wait. While such an ad runs, Twitch sends no live video at all, whatever way it's
 * asked for, so the ad blocker (android/assets/twitch-vaft.js) can only keep the picture black: 30 to 45 s on a channel
 * that has them (2026-12-27: 1 live channel in 14, signed out). But a channel's stream is recorded as it goes, and the
 * recording has no ads in it: it plays here, over the black, until the live picture is there. It runs half a minute or so
 * behind, so the change skips ahead a little. The same in an ad later on, when the blocker finds nothing else to show.
 * Channels that don't record, or only for subscribers (4 of 20), wait on black as before.
 *
 * main.cjs puts this in front of the blocker, in Twitch's own page, with `loadHls` (electron/vendor/hls.light.min.js).
 * It only listens to the blocker, which stays as its makers wrote it. Tested by scripts/dev/twitch-recording-test.cjs.
 */
(() => {
	if (window !== window.top || location.hostname !== 'www.twitch.tv' || window.__catalogRecording) return;
	/** For the test: what it's doing, and how long the last one took to show. */
	const state = (window.__catalogRecording = { showing: false, channel: '', tookMs: 0, times: 0, why: '', ads: false });
	const CLIENT = 'kimne78kx3ncx6brgo4mv6wki5h1ko'; // (Twitch's own website's.)
	/** Behind the recording's end: its pieces are 10 s, and the next has to be there in time. */
	const BEHIND = 22;
	const NOT_AGAIN_FOR = 10 * 60_000;
	/** A failed recording lookup or playback is tried again sooner than a channel with no public recording. */
	const TRY_AGAIN_FOR = 45_000;
	const NOT_CHANNELS = /^(directory|videos|settings|search|subscriptions|inventory|drops|wallet|friends|downloads|jobs|p|turbo|prime|store|following)$/i;
	// Taken before the blocker puts its own in their place.
	const ask = window.fetch.bind(window);
	const Real = window.Worker;

	// The blocker plays the live picture as soon as it's there, while Twitch still counts its ad down over it: "Ad (0:24)" and
	// "Learn More" on a stream without an ad. Those go, and the blocker's own note. The player's buttons (they all have a
	// data-a-target) stay.
	const labels = document.createElement('style');
	labels.textContent = '.player-adblock-notice,[data-a-target="video-ad-label"],[data-a-target="video-ad-countdown"],.video-player__overlay:has([data-a-target="video-ad-label"]) button:not([data-a-target]),html.catalog-ad .video-player__overlay button:not([data-a-target]){display:none!important}';
	const hideLabels = () => { if (!labels.isConnected) (document.head ?? document.documentElement)?.append(labels); };
	hideLabels();
	document.addEventListener('DOMContentLoaded', hideLabels);

	let said = { hasAds: false };
	let saidAt = 0;
	let adGone = 0;
	let cover = null;
	/** When each channel may be tried again (none now, no public recording for ten minutes, or a short wait after an error). */
	const nothingAt = new Map();

	// The blocker's messages about ads come from the player's worker.
	window.Worker = class extends Real {
		constructor(...how) {
			super(...how);
			this.addEventListener('message', ({ data }) => {
				if (data?.key !== 'UpdateAdBlockBanner') return;
				said = data;
				state.ads = Boolean(data.hasAds);
				saidAt = performance.now();
				// ("Learn More" is there a moment before the label: from the ad's start until a while after its end.)
				if (data.hasAds) {
					document.documentElement.classList.add('catalog-ad');
					clearTimeout(adGone);
					adGone = setTimeout(() => document.documentElement.classList.remove('catalog-ad'), 60_000);
				}
				// (Before the stream starts there's never anything else; later on the blocker mostly finds a copy without it.)
				if (data.hasAds && (!data.isMidroll || data.allBackupsAdLaden)) start();
			});
		}
	};

	const channelHere = () => {
		const [name, more] = location.pathname.split('/').filter(Boolean);
		return !more && /^\w{2,25}$/.test(name ?? '') && !NOT_CHANNELS.test(name) ? name.toLowerCase() : '';
	};
	const twitchVideo = () => [...document.querySelectorAll('.video-player video')].find((one) => !one.dataset.catalogRecording);

	const twitch = (query, variables) =>
		ask('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-ID': CLIENT }, body: JSON.stringify({ query, variables }) }).then((r) => r.json());

	/** The address of what's being recorded of the channel now; '' when there's none anyone may watch. */
	async function recordingOf(channel) {
		const { data } = await twitch('query($login:String!){user(login:$login){stream{archiveVideo{id status}}}}', { login: channel });
		const video = data?.user?.stream?.archiveVideo;
		if (video?.status !== 'RECORDING') return '';
		const token = (await twitch('query($id:ID!){videoPlaybackAccessToken(id:$id,params:{platform:"web",playerBackend:"mediaplayer",playerType:"site"}){value signature}}', { id: video.id })).data?.videoPlaybackAccessToken;
		if (!token) return '';
		const list = `https://usher.ttvnw.net/vod/${video.id}.m3u8?${new URLSearchParams({ sig: token.signature, token: token.value, allow_source: 'true', player_backend: 'mediaplayer', platform: 'web' })}`;
		const answer = await ask(list);
		if (!answer.ok) throw new Error(`usher answered ${answer.status}`);
		return URL.createObjectURL(new Blob([await answer.text()], { type: 'application/vnd.apple.mpegurl' }));
	}

	async function start() {
		const channel = channelHere();
		if (cover || !channel || !twitchVideo() || performance.now() < (nothingAt.get(channel) ?? 0)) return;
		const mine = (cover = { channel, video: null, hls: null, timer: 0, list: '', paused: false });
		const began = performance.now();
		const nothing = (why, wait = TRY_AGAIN_FOR) => {
			if (cover !== mine) return;
			state.why = why;
			nothingAt.set(channel, performance.now() + wait);
			stop(mine);
		};
		try {
			mine.list = await recordingOf(channel);
			if (cover !== mine) {
				if (mine.list) URL.revokeObjectURL(mine.list);
				return;
			}
			if (!mine.list) return nothing('no recording', NOT_AGAIN_FOR);
			const Hls = loadHls();
			const video = (mine.video = document.createElement('video'));
			video.dataset.catalogRecording = 'yes';
			// (Twitch's own controls stay on top and get the clicks.)
			video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;pointer-events:none;opacity:0';
			follow(mine);
			// (The channel or player changed while following: nothing of this one is left to set up.)
			if (cover !== mine) return;
			const hls = (mine.hls = new Hls({ enableWorker: false, liveSyncDuration: BEHIND, liveMaxLatencyDuration: BEHIND * 3, maxBufferLength: 20, capLevelToPlayerSize: true, abrEwmaDefaultEstimate: 8_000_000 }));
			hls.on(Hls.Events.ERROR, (_event, error) => { if (error.fatal) nothing(String(error.details)); });
			video.addEventListener('playing', () => {
				if (state.showing || cover !== mine) return;
				video.style.opacity = '1';
				document.documentElement.classList.add('catalog-recording');
				Object.assign(state, { showing: true, channel, tookMs: Math.round(performance.now() - began), times: state.times + 1, why: '' });
			});
			hls.loadSource(mine.list);
			hls.attachMedia(video);
			mine.timer = setInterval(() => {
				if (cover !== mine) { clearInterval(mine.timer); return; }
				follow(mine);
			}, 200);
		} catch (error) {
			nothing(String(error?.message ?? error));
		}
	}

	/** Keeps the recording on Twitch's video, as loud as it is, and leaves once the live picture really plays. */
	function follow(mine) {
		if (cover !== mine) return;
		const { video } = mine;
		const live = twitchVideo();
		if (channelHere() !== mine.channel || !live) {
			// (The player is put in again now and then: gone for 3 s is gone.)
			mine.goneSince ??= performance.now();
			if (channelHere() !== mine.channel || performance.now() - mine.goneSince > 3000) stop(mine);
			return;
		}
		mine.goneSince = undefined;
		if (live.nextSibling !== video) live.after(video);
		const now = performance.now();
		const adsOver = !said.hasAds || now - saidAt > 15_000;
		mine.overSince = adsOver ? mine.overSince ?? now : undefined;
		// (vaft can already be playing a clean live copy while its banner still says hasAds:
		// what the live picture does decides, not the banner. The recording mutes the moment it
		// moves, then leaves after a few steady ticks, so the two are never heard together.)
		const moved = live.currentTime !== mine.at && !live.paused && live.readyState >= 3 && live.videoHeight > 0;
		mine.at = live.currentTime;
		mine.playingSince = moved ? mine.playingSince ?? now : undefined;
		video.volume = live.volume;
		video.muted = live.muted || Boolean(mine.playingSince);
		if (!mine.paused && video.paused && video.readyState >= 2) video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });
		if ((mine.playingSince && now - mine.playingSince > 700) || (mine.overSince && now - mine.overSince > 20_000)) stop(mine);
	}

	function stop(mine = cover) {
		if (!mine) return;
		if (cover === mine) {
			cover = null;
			state.showing = false;
			document.documentElement.classList.remove('catalog-recording');
		}
		clearInterval(mine.timer);
		mine.hls?.destroy();
		mine.video?.remove();
		if (mine.list) URL.revokeObjectURL(mine.list);
	}

	function togglePause() {
		if (!cover || !cover.video) return;
		cover.paused = !cover.paused;
		if (cover.paused) cover.video.pause();
	}

	// Twitch's pause button and keys are about the live video, which isn't there yet: they pause the recording.
	document.addEventListener('click', (event) => {
		if (!state.showing || !event.target.closest?.('[data-a-target="player-play-pause-button"]')) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		togglePause();
	}, true);
	document.addEventListener('keydown', (event) => {
		if (!state.showing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
		const key = (event.key || '').toLowerCase();
		if (key !== ' ' && key !== 'k') return;
		const target = event.target;
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		togglePause();
	}, true);
})();
