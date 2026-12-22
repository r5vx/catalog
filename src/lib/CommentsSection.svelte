<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import { shownName } from '$lib/profanity';
	import { whenNear } from '$lib/whenNear';

	interface CatalogComment {
		id: number;
		parentId: number | null;
		account: string;
		name: string;
		avatar: number;
		nameStyle: string | null;
		body: string;
		rating: number | null;
		spoiler: boolean;
		at: number;
		votes: number;
		voted: boolean;
		mine: boolean;
		nameChecked?: boolean;
	}

	interface ExternalComment {
		id: string;
		author: string;
		avatar?: string | null;
		rating?: number | null;
		body: string;
		at: number;
		source: string;
		url?: string;
	}

	let {
		tkey,
		title,
		href = '',
		poster = null,
		externalKind = '',
		externalId = '',
		externalMeta = 0,
		userRating = null,
		promptRating = false,
		compact = false
	}: {
		tkey: string;
		title: string;
		href?: string;
		poster?: string | null;
		externalKind?: 'movie' | 'tv' | 'manga' | 'anime' | '';
		externalId?: string;
		externalMeta?: number;
		userRating?: number | null;
		promptRating?: boolean | number | null;
		compact?: boolean;
	} = $props();

	const effectiveRating = $derived(userRating ?? (typeof promptRating === 'number' ? promptRating : null));

	type Me = { id: string; name: string; avatar: number };
	const me = $derived(page.data.onlineMe as Me | null | undefined);

	let sort = $state<'top' | 'new'>('top');
	let comments = $state<CatalogComment[]>([]);
	let webComments = $state<ExternalComment[]>([]);
	let loading = $state(true);
	let webLoading = $state(false);
	let draft = $state('');
	let spoiler = $state(false);
	let includeRating = $state(false);
	let posting = $state(false);
	let replyTo = $state<CatalogComment | null>(null);
	let revealed = $state<Record<number, boolean>>({});
	let expandedWeb = $state<Record<string, boolean>>({});
	let webShown = $state(12);
	let errorMsg = $state('');
	let composerEl = $state<HTMLTextAreaElement | null>(null);
	let catalogLook = 0;
	let webLook = 0;
	let commentsKey = '';

	$effect(() => {
		if (promptRating && effectiveRating) {
			includeRating = true;
		}
	});

	async function loadCatalog() {
		const look = ++catalogLook;
		// This component stays mounted while moving between title pages: never show the old title's
		// comments under the new one, and ignore a slow answer that arrives after a newer request.
		if (commentsKey !== tkey) {
			commentsKey = tkey;
			comments = [];
		}
		loading = true;
		try {
			const res = await fetch(`/api/comments?tkey=${encodeURIComponent(tkey)}&sort=${sort}`);
			if (res.ok) {
				const data = (await res.json()) as { comments?: CatalogComment[] };
				if (look !== catalogLook) return;
				// Seen by every Catalog user: flagged names masked as on the leaderboards (an older meeting point doesn't).
				comments = (data.comments ?? []).map((c) => ({ ...c, name: shownName(c) }));
			}
		} catch {}
		finally {
			if (look === catalogLook) loading = false;
		}
	}

	async function loadWeb() {
		const look = ++webLook;
		// Reviews belong to the current title: clear the previous title's while fetching, and let
		// only the newest request fill the list (a late reply used to land under the new title).
		webComments = [];
		webShown = 12;
		expandedWeb = {};
		if (!externalKind) { webLoading = false; return; }
		webLoading = true;
		try {
			const qs = new URLSearchParams({ external: '1', kind: externalKind, title });
			if (externalId) qs.set('id', externalId);
			if (externalMeta) qs.set('meta', String(externalMeta));
			const res = await fetch(`/api/comments?${qs}`);
			if (res.ok) {
				const data = (await res.json()) as { comments?: ExternalComment[] };
				if (look !== webLook) return;
				webComments = data.comments ?? [];
			}
		} catch {}
		finally {
			if (look === webLook) webLoading = false;
		}
	}

	/**
	 * Set by `whenNear` on the section below, once it's nearly on screen.
	 *
	 * Comments sit at the very bottom of a title page, and what other sites say about a title
	 * was the slowest question the page asked (2.2 s): asking it the moment the page opened put
	 * it in front of the episodes and the Watch button (2026-12-19).
	 */
	let near = $state(false);

	$effect(() => {
		tkey;
		sort;
		if (!near) return;
		void loadCatalog();
	});

	$effect(() => {
		tkey;
		externalKind;
		externalId;
		externalMeta;
		title;
		if (!near) return;
		void loadWeb();
	});

	async function submit() {
		const text = draft.trim();
		if (!text || posting) return;
		posting = true;
		errorMsg = '';
		try {
			const res = await fetch('/api/comments', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					tkey,
					body: text,
					parentId: replyTo ? (replyTo.parentId ?? replyTo.id) : null,
					rating: includeRating && effectiveRating ? effectiveRating : null,
					spoiler,
					title,
					poster,
					href: href || (typeof window !== 'undefined' ? window.location.pathname + window.location.search : '')
				})
			});
			if (res.ok) {
				draft = '';
				spoiler = false;
				replyTo = null;
				await loadCatalog();
			} else {
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				errorMsg = err.error || 'Could not post comment';
			}
		} catch {
			errorMsg = 'Could not post comment';
		}
		posting = false;
	}

	async function vote(c: CatalogComment) {
		const wasVoted = c.voted;
		comments = comments.map((row) =>
			row.id === c.id ? { ...row, voted: !wasVoted, votes: Math.max(0, row.votes + (wasVoted ? -1 : 1)) } : row
		);
		await fetch('/api/comments', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id: c.id })
		}).catch(() => {});
	}

	async function remove(c: CatalogComment) {
		comments = comments.filter((row) => row.id !== c.id);
		await fetch(`/api/comments?id=${c.id}`, { method: 'DELETE' }).catch(() => {});
	}

	function timeAgo(ms: number): string {
		const diff = Math.max(0, Date.now() - ms);
		const m = Math.floor(diff / 60_000);
		if (m < 1) return 'just now';
		if (m < 60) return `${m}m ago`;
		const h = Math.floor(m / 60);
		if (h < 24) return `${h}h ago`;
		const d = Math.floor(h / 24);
		if (d < 30) return `${d}d ago`;
		return new Date(ms).toLocaleDateString();
	}

	const topLevel = $derived(comments.filter((c) => !c.parentId));
	const repliesFor = (id: number) => comments.filter((c) => c.parentId === id);
	const totalCount = $derived(comments.length + webComments.length);
</script>

<section class="comments-shell" class:compact aria-label="Comments" use:whenNear={() => (near = true)}>
	<header class="cs-header">
		<div class="cs-title-group">
			{#if !compact}<h3>Comments</h3>{/if}
			<span class="cs-total">{totalCount}</span>
		</div>
		<div class="cs-sort" role="group" aria-label="Sort comments">
			<button type="button" class:on={sort === 'top'} onclick={() => (sort = 'top')}>Top</button>
			<button type="button" class:on={sort === 'new'} onclick={() => (sort = 'new')}>Newest</button>
		</div>
	</header>

	{#if promptRating && effectiveRating}
		<div class="cs-prompt">
			<span>You rated this <strong><Icon name="star" size="1em" filled inline /> {effectiveRating}</strong> — share a quick thought?</span>
		</div>
	{/if}

	<form class="cs-composer" onsubmit={(e) => { e.preventDefault(); void submit(); }}>
		<div class="cs-compose-row">
			<div class="cs-me-av">
				{#if me?.id}
					<Avatar id={me.id} name={me.name || 'You'} rev={me.avatar ?? 0} size={compact ? 30 : 36} />
				{:else}
					<span class="cs-fallback-av">Y</span>
				{/if}
			</div>
			<div class="cs-compose-box">
				{#if replyTo}
					<div class="cs-reply-banner">
						<span>Replying to <strong>{replyTo.name}</strong></span>
						<button type="button" onclick={() => (replyTo = null)} aria-label="Cancel reply"><Icon name="x" size={14} /></button>
					</div>
				{/if}
				<textarea
					bind:this={composerEl}
					bind:value={draft}
					rows={1}
					maxlength="1200"
					placeholder={replyTo ? `Reply to ${replyTo.name}…` : `Add a comment…`}
					onkeydown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void submit(); } }}
				></textarea>
				<div class="cs-compose-bar">
					<div class="cs-compose-toggles">
						<button type="button" class="cs-chip" class:on={spoiler} onclick={() => (spoiler = !spoiler)}>
							Spoiler
						</button>
						{#if effectiveRating}
							<button type="button" class="cs-chip" class:on={includeRating} onclick={() => (includeRating = !includeRating)}>
								<Icon name="star" size="1em" filled inline /> {effectiveRating}
							</button>
						{/if}
					</div>
					<button type="submit" class="cs-post-btn" disabled={!draft.trim() || posting}>
						{posting ? 'Posting…' : replyTo ? 'Reply' : 'Post'}
					</button>
				</div>
			</div>
		</div>
		{#if errorMsg}<p class="cs-err">{errorMsg}</p>{/if}
	</form>

	<!-- Catalog comments (always on top) -->
	{#if loading && !comments.length}
		<p class="cs-muted">Loading comments…</p>
	{:else if topLevel.length}
		<ul class="cs-feed">
			{#each topLevel as c (c.id)}
				{@const reps = repliesFor(c.id)}
				<li class="cs-item">
					<div class="cs-av">
						{#if c.account && !c.account.startsWith('local:')}
							<Avatar id={c.account} name={c.name} rev={c.avatar ?? 0} size={compact ? 30 : 36} />
						{:else}
							<span class="cs-fallback-av">{(c.name || '?')[0].toUpperCase()}</span>
						{/if}
					</div>
					<div class="cs-body">
						<div class="cs-meta">
							<strong class="cs-name" data-no-translate>{c.name}</strong>
							<span class="cs-badge catalog" title="Catalog member">★ Catalog</span>
							{#if c.rating}<span class="cs-score"><Icon name="star" size="1em" filled inline /> {c.rating}</span>{/if}
							<span class="cs-time">{timeAgo(c.at)}</span>
						</div>
						{#if c.spoiler && !revealed[c.id]}
							<button type="button" class="cs-spoiler" onclick={() => (revealed = { ...revealed, [c.id]: true })}>
								Spoiler — click to reveal
							</button>
						{:else}
							<p class="cs-text" data-no-translate>{c.body}</p>
						{/if}
						<div class="cs-actions">
							<button type="button" class="cs-act" class:voted={c.voted} onclick={() => void vote(c)}>
								▲ <span>{c.votes}</span>
							</button>
							<button type="button" class="cs-act" onclick={() => { replyTo = c; composerEl?.focus(); }}>
								Reply
							</button>
							{#if c.mine}
								<button type="button" class="cs-act danger" onclick={() => void remove(c)}>Delete</button>
							{/if}
						</div>

						{#if reps.length}
							<ul class="cs-replies">
								{#each reps as r (r.id)}
									<li class="cs-item reply">
										<div class="cs-av">
											{#if r.account && !r.account.startsWith('local:')}
												<Avatar id={r.account} name={r.name} rev={r.avatar ?? 0} size={26} />
											{:else}
												<span class="cs-fallback-av sm">{(r.name || '?')[0].toUpperCase()}</span>
											{/if}
										</div>
										<div class="cs-body">
											<div class="cs-meta">
												<strong class="cs-name" data-no-translate>{r.name}</strong>
												<span class="cs-badge catalog">★ Catalog</span>
												<span class="cs-time">{timeAgo(r.at)}</span>
											</div>
											{#if r.spoiler && !revealed[r.id]}
												<button type="button" class="cs-spoiler" onclick={() => (revealed = { ...revealed, [r.id]: true })}>
													Spoiler — click to reveal
												</button>
											{:else}
												<p class="cs-text" data-no-translate>{r.body}</p>
											{/if}
											<div class="cs-actions">
												<button type="button" class="cs-act" class:voted={r.voted} onclick={() => void vote(r)}>
													▲ <span>{r.votes}</span>
												</button>
												{#if r.mine}
													<button type="button" class="cs-act danger" onclick={() => void remove(r)}>Delete</button>
												{/if}
											</div>
										</div>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{:else if !webComments.length && !webLoading}
		<p class="cs-muted">No comments yet — start the conversation.</p>
	{/if}

	<!-- Web reviews seamlessly below Catalog comments -->
	{#if externalKind && (webLoading || webComments.length)}
		<div class="cs-divider">
			<span>From the web</span>
		</div>
		{#if webLoading && !webComments.length}
			<p class="cs-muted">Loading reviews from the web…</p>
		{:else}
			<ul class="cs-feed web-feed">
				{#each webComments.slice(0, webShown) as w (w.id)}
					{@const isLong = w.body.length > 360}
					{@const isOpen = Boolean(expandedWeb[w.id])}
					<li class="cs-item">
						<div class="cs-av">
							{#if w.avatar}
								<img class="cs-web-img" src={w.avatar} alt="" loading="lazy" referrerpolicy="no-referrer" />
							{:else}
								<span class="cs-fallback-av">{(w.author || '?')[0].toUpperCase()}</span>
							{/if}
						</div>
						<div class="cs-body">
							<div class="cs-meta">
								<strong class="cs-name">{w.author}</strong>
								<span class="cs-badge web">{w.source}</span>
								{#if w.rating}<span class="cs-score"><Icon name="star" size="1em" filled inline /> {w.rating}/10</span>{/if}
								<span class="cs-time">{timeAgo(w.at)}</span>
							</div>
							<p class="cs-text" data-no-translate>{isLong && !isOpen ? w.body.slice(0, 360) + '…' : w.body}</p>
							<div class="cs-actions">
								{#if isLong}
									<button type="button" class="cs-act" onclick={() => (expandedWeb = { ...expandedWeb, [w.id]: !isOpen })}>
										{isOpen ? 'Show less' : 'Read more'}
									</button>
								{/if}
								{#if w.url}
									<a class="cs-site-btn" href={w.url} target="_blank" rel="noopener noreferrer">
										View on {w.source} ↗
									</a>
								{/if}
							</div>
						</div>
					</li>
				{/each}
			</ul>
			{#if webComments.length > webShown}
				<button type="button" class="cs-more-btn" onclick={() => (webShown += 15)}>
					Show more reviews ({webComments.length - webShown} more)
				</button>
			{/if}
		{/if}
	{/if}
</section>

<style>
	.comments-shell {
		margin-top: 28px;
		padding-top: 22px;
		border-top: 1px solid var(--rule);
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.comments-shell.compact {
		margin-top: 0;
		padding-top: 4px;
		border-top: 0;
		gap: 12px;
	}
	.cs-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.cs-title-group {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.cs-title-group h3 {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.cs-total {
		font-size: var(--text-xs);
		font-weight: 700;
		padding: 2px 8px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		color: var(--ink-soft);
	}
	.cs-sort {
		display: inline-flex;
		padding: 2px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--surface) 85%, transparent);
		border: 1px solid var(--rule);
	}
	.cs-sort button {
		border: 0;
		background: transparent;
		color: var(--ink-soft);
		font-size: var(--text-xs);
		font-weight: 600;
		padding: 4px 12px;
		border-radius: 999px;
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}
	.cs-sort button.on {
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: var(--accent);
	}
	.cs-prompt {
		padding: 10px 14px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--accent) 12%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
		font-size: var(--text-sm);
	}
	.cs-composer {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.cs-compose-row {
		display: flex;
		align-items: flex-start;
		gap: 10px;
	}
	.cs-me-av, .cs-av {
		flex: none;
		padding-top: 2px;
	}
	.cs-fallback-av {
		width: 34px;
		height: 34px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-weight: 700;
		font-size: var(--text-sm);
		background: color-mix(in srgb, var(--accent) 22%, var(--surface));
		color: var(--ink);
	}
	.cs-fallback-av.sm, .compact .cs-fallback-av {
		width: 28px;
		height: 28px;
		font-size: var(--text-xs);
	}
	.cs-compose-box {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		border-radius: 14px;
		background: color-mix(in srgb, var(--surface) 75%, var(--paper));
		border: 1px solid var(--rule);
		transition: border-color 0.15s;
		overflow: hidden;
	}
	.cs-compose-box:focus-within {
		border-color: color-mix(in srgb, var(--accent) 65%, var(--rule));
	}
	.cs-reply-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 6px 12px;
		font-size: var(--text-xs);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
		border-bottom: 1px solid var(--rule);
		color: var(--ink-soft);
	}
	.cs-reply-banner button {
		border: 0;
		background: none;
		color: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}
	.cs-compose-box textarea {
		width: 100%;
		box-sizing: border-box;
		border: 0;
		background: transparent;
		color: var(--ink);
		padding: 8px 12px 4px;
		min-height: 36px;
		max-height: 160px;
		font: inherit;
		font-size: var(--text-sm);
		line-height: 1.4;
		resize: vertical;
		outline: none;
	}
	.cs-more-btn {
		align-self: flex-start;
		padding: 6px 14px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.cs-more-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
	}
	.cs-compose-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 10px 8px;
	}
	.cs-compose-toggles {
		display: inline-flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.cs-chip {
		border: 1px solid var(--rule);
		background: transparent;
		color: var(--ink-soft);
		font-size: var(--text-xs);
		font-weight: 600;
		padding: 4px 10px;
		border-radius: 999px;
		cursor: pointer;
	}
	.cs-chip.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}
	.cs-post-btn {
		border: 0;
		border-radius: 999px;
		padding: 6px 16px;
		font-size: var(--text-sm);
		font-weight: 700;
		background: var(--accent);
		color: #0b0b0e;
		cursor: pointer;
	}
	.cs-post-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.cs-err {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--danger);
	}
	.cs-muted {
		margin: 4px 0;
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}
	.cs-feed {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.cs-item {
		display: flex;
		align-items: flex-start;
		gap: 10px;
	}
	.cs-web-img {
		width: 34px;
		height: 34px;
		border-radius: 50%;
		object-fit: cover;
		display: block;
	}
	.compact .cs-web-img {
		width: 28px;
		height: 28px;
	}
	.cs-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.cs-meta {
		display: flex;
		align-items: center;
		gap: 7px;
		flex-wrap: wrap;
		font-size: var(--text-sm);
	}
	.cs-name {
		font-weight: 700;
		color: var(--ink);
	}
	.cs-badge {
		font-size: var(--text-2xs);
		font-weight: 700;
		padding: 2px 7px;
		border-radius: 999px;
		letter-spacing: 0.02em;
	}
	.cs-badge.catalog {
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: var(--accent);
	}
	.cs-badge.web {
		background: color-mix(in srgb, var(--ink) 10%, transparent);
		color: var(--ink-soft);
	}
	.cs-score {
		font-size: var(--text-xs);
		font-weight: 700;
		color: #f5c542;
	}
	.cs-time {
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}
	.cs-text {
		margin: 2px 0 0;
		font-size: var(--text-md);
		line-height: 1.52;
		color: var(--ink);
		white-space: pre-wrap;
		word-break: break-word;
	}
	.compact .cs-text {
		font-size: var(--text-sm);
	}
	.cs-spoiler {
		align-self: flex-start;
		margin-top: 2px;
		padding: 6px 12px;
		border-radius: 8px;
		border: 1px dashed var(--rule);
		background: color-mix(in srgb, var(--ink) 6%, transparent);
		color: var(--ink-soft);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.cs-actions {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 3px;
		flex-wrap: wrap;
	}
	.cs-act {
		border: 0;
		background: transparent;
		color: var(--ink-soft);
		font-size: var(--text-xs);
		font-weight: 600;
		padding: 2px 4px;
		border-radius: 6px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.cs-act:hover {
		color: var(--ink);
	}
	.cs-act.voted {
		color: var(--accent);
	}
	.cs-act.danger:hover {
		color: var(--danger);
	}
	.cs-site-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-xs);
		font-weight: 600;
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: color-mix(in srgb, var(--surface) 80%, transparent);
		color: var(--ink-soft);
		text-decoration: none;
	}
	.cs-site-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
	}
	.cs-replies {
		list-style: none;
		margin: 10px 0 0;
		padding: 0 0 0 14px;
		border-left: 2px solid color-mix(in srgb, var(--ink) 12%, transparent);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.cs-divider {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 6px;
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}
	.cs-divider::before,
	.cs-divider::after {
		content: '';
		flex: 1;
		height: 1px;
		background: var(--rule);
	}
</style>
