<script lang="ts">
	/**
	 * Where you can watch it, in your country.
	 *
	 * The question a library can't normally answer — you know you want to see
	 * it, the problem is finding it. Asked for as this part of the page is
	 * scrolled towards, because it's a slow network round trip and neither the
	 * poster nor the episodes should wait behind it.
	 */
	import { whenNear } from '$lib/whenNear';

	type Offer = { name: string; logo: string | null };

	type Where = {
		region: string;
		link: string | null;
		stream: Offer[];
		free: Offer[];
		rent: Offer[];
		buy: Offer[];
	};

	let {
		entryId = null,
		source = null,
		sourceId = null,
		title = null,
		year = null
	}: {
		/** For something in the library — the answer gets kept on the entry. */
		entryId?: number | null;
		source?: string | null;
		sourceId?: string | null;
		title?: string | null;
		year?: number | null;
	} = $props();

	/**
	 * Each service's own search, with the title filled in, so a logo takes you to it there.
	 * A service not listed here (or whose search can't be linked to) goes to the full listings
	 * instead, which link to every one.
	 */
	const SEARCHES: [RegExp, (q: string) => string][] = [
		[/netflix/i, (q) => `https://www.netflix.com/search?q=${q}`],
		[/amazon|prime video/i, (q) => `https://www.amazon.com/s?k=${q}&i=instant-video`],
		[/hulu/i, (q) => `https://www.hulu.com/search?q=${q}`],
		[/apple tv/i, (q) => `https://tv.apple.com/search?term=${q}`],
		[/google play/i, (q) => `https://play.google.com/store/search?q=${q}&c=movies`],
		[/youtube/i, (q) => `https://www.youtube.com/results?search_query=${q}`],
		[/crunchyroll/i, (q) => `https://www.crunchyroll.com/search?q=${q}`],
		[/tubi/i, (q) => `https://tubitv.com/search/${q}`],
		[/national film board|\bnfb\b/i, (q) => `https://www.nfb.ca/search/?q=${q}`],
		[/^arte\b/i, (q) => `https://www.arte.tv/en/search/?q=${q}`],
	];

	function linkFor(offer: Offer): string | null {
		const search = SEARCHES.find(([name]) => name.test(offer.name))?.[1];
		return search && title ? search(encodeURIComponent(title)) : (where?.link ?? null);
	}

	let where = $state<Where | null>(null);
	let looking = $state(false);
	let asked = $state(false);

	const rows = $derived(
		where
			? [
					{ label: 'Streaming', offers: where.stream },
					{ label: 'Free', offers: where.free },
					{ label: 'Rent', offers: where.rent },
					{ label: 'Buy', offers: where.buy }
				]
					// TMDB can list a service twice in one row (The CW, for Astro Boy), which stopped
					// the whole section showing: once each.
					.map((row) => ({ ...row, offers: row.offers.filter((o, i, all) => all.findIndex((x) => x.name === o.name) === i) }))
					.filter((row) => row.offers.length > 0)
			: []
	);

	/** The country the answer is for, written the way people say it. */
	const country = $derived.by(() => {
		if (!where) return '';
		try {
			return new Intl.DisplayNames(undefined, { type: 'region' }).of(where.region) ?? where.region;
		} catch {
			return where.region;
		}
	});

	/**
	 * Set by `whenNear` on the marker below, once this part of the page is nearly on screen.
	 * Looking a title up with every streaming service took 1.3 s, and it was asked for as the
	 * page opened even though it sits well below what you first see (2026-12-19).
	 */
	let near = $state(false);

	$effect(() => {
		if (!near) return;
		// Read up front so the effect re-runs when the page shows a different
		// title, rather than holding the first one's answer.
		const query = entryId
			? `entry=${entryId}`
			: source && sourceId
				? `source=${source}&id=${encodeURIComponent(sourceId)}` +
					`&title=${encodeURIComponent(title ?? '')}&year=${year ?? ''}`
				: '';

		if (!query) return;

		let stop = false;
		where = null;
		asked = false;
		looking = true;

		fetch(`/api/providers?${query}`)
			.then((response) => (response.ok ? response.json() : null))
			.then((payload) => {
				if (stop) return;
				where = payload?.where ?? null;
				asked = true;
			})
			.catch(() => {
				// Offline. The section simply doesn't appear.
			})
			.finally(() => {
				if (!stop) looking = false;
			});

		return () => {
			stop = true;
		};
	});
</script>

{#if !near}
	<!-- Nothing to show yet: a marker of no height, so the lookup starts as this is scrolled to. -->
	<div class="watch-marker" use:whenNear={() => (near = true)} aria-hidden="true"></div>
{:else if looking}
	<section class="watch">
		<h2 class="label">Where to watch</h2>
		<p class="faint small">Checking…</p>
	</section>
{:else if rows.length > 0}
	<section class="watch">
		<h2 class="label">Where to watch <span class="faint where">in {country}</span></h2>

		{#each rows as row (row.label)}
			<div class="row">
				<span class="kind faint">{row.label}</span>
				<ul>
					{#each row.offers as offer (offer.name)}
						{@const href = linkFor(offer)}
						<li>
							<svelte:element this={href ? 'a' : 'span'} class="offer" {href} target={href ? '_blank' : undefined} rel={href ? 'noreferrer' : undefined}>
								{#if offer.logo}
									<!-- Not lazy: they're 92px icons, a handful at a time, and
									     they arrive after the rest of the page anyway. -->
									<img src={offer.logo} alt="" />
								{/if}
								<span>{offer.name}</span>
							</svelte:element>
						</li>
					{/each}
				</ul>
			</div>
		{/each}

		{#if where?.link}
			<p class="small">
				<a href={where.link} target="_blank" rel="noreferrer">
					Full listings &rarr;
				</a>
				<span class="faint">· from JustWatch</span>
			</p>
		{/if}
	</section>
{:else if asked && where}
	<section class="watch">
		<h2 class="label">Where to watch</h2>
		<p class="faint small">Not streaming anywhere in {country} right now.</p>
	</section>
{/if}

<style>
	/* Takes up nothing: it's only there for the observer to watch. */
	.watch-marker {
		height: 0;
	}
	.label {
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 0 10px;
	}

	.where {
		text-transform: none;
		letter-spacing: 0;
		font-weight: 500;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: 9px;
	}

	.kind {
		flex: 0 0 66px;
		font-size: var(--text-xs);
	}

	ul {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		margin: 0;
		padding: 0;
	}

	/* The service's logo and its name, together a link to it. */
	.offer {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		font-size: var(--text-xs);
		padding: 3px 10px 3px 3px;
		border: 1px solid var(--rule);
		border-radius: 9px;
		background: var(--surface);
		color: var(--ink);
	}

	a.offer:hover {
		border-color: var(--accent);
	}

	.offer img {
		width: 28px;
		height: 28px;
		border-radius: 6px;
		display: block;
		background: var(--surface-2);
	}

	.offer:not(:has(img)) {
		padding-left: 10px;
	}

	.small {
		font-size: var(--text-xs);
		margin: 6px 0 0;
	}

	.small a {
		color: var(--accent);
	}

	.small a:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
