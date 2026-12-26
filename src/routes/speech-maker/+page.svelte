<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { SubtitleSync } from '$lib/subtitleSync';

	/**
	 * The computer hearing an episode's (or film's) sound track by itself, in a window nobody
	 * sees (electron/main.cjs opens it when /api/watch/speech/prepare asks): for a TV, so it can
	 * auto-time subtitles without doing that work. Starts where the TV is (`from`), keeps what it
	 * has heard after each part (src/lib/subtitleSync.ts, `keepAsItGoes`), so the TV times from the
	 * first few minutes within seconds, and closes once it has the whole of it.
	 *
	 * Up to 15 minutes: it took 4 minutes to give up before, and a slow laptop busy with other TVs'
	 * jobs never finished in time (seen 2026-10-31).
	 */
	type File = { fid: number };
	type Episode = { season: number; episode: number; files: File[]; shareKey?: string };

	let status = $state('Starting…');
	const params = page.url.searchParams;

	onMount(() => {
		let sync: SubtitleSync | null = null;
		const finish = () => {
			sync?.destroy();
			// ?stay=1 keeps it open, for trying it in a browser.
			if (!params.has('stay')) window.close();
		};
		const giveUp = setTimeout(finish, 15 * 60 * 1000);

		(async () => {
			const type = params.get('type') === 'tv' ? 'tv' : 'movie';
			const season = Number(params.get('season')) || 0;
			const episode = Number(params.get('episode')) || 0;
			const fid = Number(params.get('fid')) || 0;
			// Another source's copy: the playlist the TV is playing (or, when it plays an outside
			// address, the same copy asked for again here), kept under the copy's share key.
			const copy = params.get('copy') ?? '';
			const stream = params.get('stream') ?? '';
			const key = copy || fid;
			let link = copy && stream.startsWith('/api/') ? stream : '';
			if (!link && copy) {
				// Like another source's stream in the player: by its share key and file number.
				link = await fetch(`/api/watch/stream?share_key=${encodeURIComponent(copy)}&fid=${fid}&ahead=1`)
					.then((r) => (r.ok ? (r.json() as Promise<{ url?: string }>) : {}))
					.then((r: { url?: string }) => r.url ?? '');
			}
			if (!link && !copy) {
				const query = new URLSearchParams({ title: params.get('title') ?? '', type, year: params.get('year') ?? '', nostream: '1' });
				const data = await (await fetch(`/api/watch/resolve?${query}`)).json().catch(() => null);
				let share = data?.shareKey ?? '';
				if (type === 'tv') {
					const ep = (data?.episodes?.episodes as Episode[] | undefined)?.find((e) => e.season === season && e.episode === episode);
					share = ep?.shareKey || share;
				}
				// (Through the computer's own downloads: the next episode's sound is fetched ahead anyway, once.)
				link = await fetch(`/api/watch/stream?share_key=${encodeURIComponent(share)}&fid=${fid}&ahead=1`)
					.then((r) => (r.ok ? (r.json() as Promise<{ url?: string }>) : {}))
					.then((r: { url?: string }) => r.url ?? '');
			}
			if (!link) {
				status = 'No video.';
				return;
			}
			// Not playing anything: a stand-in video, at the start.
			// Another source's copy (Aniwave, 7Movies…): its pieces come from the same server the TV is
			// playing from, so a group of them every 5 seconds at most, not back to back. Aniwave's
			// server answered 429 (too many requests) to a TV that asked too fast (report #66, 2026-11-29).
			let lastGroup = 0;
			const gently = (first: boolean) => {
				if (key !== copy || first) return true;
				if (Date.now() - lastGroup < 5000) return false;
				lastGroup = Date.now();
				return true;
			};
			sync = new SubtitleSync(document.createElement('video'), () => [], () => 0, gently);
			status = 'Hearing…';
			// Part heard already (the computer's player keeps it as it goes): only the rest.
			const kept = await sync.resumeKept(key, params.get('lang') ?? '');
			if (kept === 'all') {
				status = 'Done.';
				return;
			}
			const ok = await sync.analyseTrack(link, params.get('lang') ?? '', key, {
				from: Number(params.get('from')) || 0,
				keepAsItGoes: true,
				resume: kept === 'partial'
			});
			status = ok ? 'Done.' : 'Could not read its sound.';
		})()
			.catch((error) => (status = `Failed: ${error}`))
			.finally(async () => {
				// Kept nothing: why, for /api/diagnostics (speechJobs).
				if (status !== 'Done.') {
					await fetch('/api/watch/speech/prepare', {
						method: 'PUT',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ fid: Number(params.get('fid')) || 0, copy: params.get('copy') ?? '', lang: params.get('lang') ?? '', outcome: status })
					}).catch(() => {});
				}
				clearTimeout(giveUp);
				finish();
			});
	});
</script>

<svelte:head><title>Hearing · Catalog</title></svelte:head>

<p>{status}</p>
