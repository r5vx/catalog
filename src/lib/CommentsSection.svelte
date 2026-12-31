<script module lang="ts">
	/** Comments begun and not posted yet, by `tkey`: still there when you come back to the page. */
	const unsent = new Map<string, string>();
</script>

<script lang="ts">
	/**
	 * What people on Catalog say about a title, a manga or a chapter (`tkey`), and below it what's written on other
	 * sites (`externalKind` and `externalId`, src/lib/server/webReviews.ts; a manga's and a chapter's, mangaComments.ts). Under a title's page, and in the manga reader.
	 */
	import Icon from '$lib/Icon.svelte';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import type { WebReview } from '$lib/server/webReviews';
	import { confirmAction } from '$lib/confirm.svelte';
	import { shownName } from '$lib/profanity';
	import { whenNear } from '$lib/whenNear';
	import { shortDate } from '$lib/dates';
	import { save } from '$lib/save.svelte';

	/** `id` below zero: written while this Catalog wasn't online, only on this computer. */
	interface CatalogComment {
		id: number;
		parentId: number | null;
		account: string;
		/** '': you. */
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

	let {
		tkey,
		title,
		href = '',
		poster = null,
		externalKind = '',
		externalId = '',
		externalMore = {},
		userRating = null,
		compact = false
	}: {
		tkey: string;
		title: string;
		href?: string;
		poster?: string | null;
		externalKind?: 'movie' | 'tv' | 'manga' | 'chapter' | 'anime' | '';
		externalId?: string;
		/** What else to ask the other sites by: a manga's year and edition, a chapter's number. */
		externalMore?: Record<string, string | undefined>;
		/** Out of ten; it can go with the comment. */
		userRating?: number | null;
		compact?: boolean;
	} = $props();

	type Me = { id: string; name: string; avatar: number };
	const me = $derived(page.data.onlineMe as Me | null | undefined);

	/** Begins again when the page goes on to another title: this section stays, and what was begun was about the last one. */
	const anew = <T,>(start: T): T => (void tkey, start);

	let sort = $state<'top' | 'new'>('top');
	let comments = $derived(anew<CatalogComment[]>([]));
	let loading = $derived(anew(true));
	/** Why the comments aren't here. */
	let problem = $derived(anew(''));
	let webComments = $state<WebReview[]>([]);
	let webLoading = $state(false);
	let webShown = $state(12);
	/** Spoilers shown and long reviews opened, by their id. */
	let opened = $derived(anew<Record<string, boolean>>({}));

	let draft = $derived(unsent.get(tkey) ?? '');
	let spoiler = $derived(anew(false));
	let withRating = $derived(anew(Boolean(userRating)));
	let replyTo = $derived(anew<CatalogComment | null>(null));
	let refused = $derived(anew(''));
	let posting = $state(false);
	let composerEl = $state<HTMLTextAreaElement | null>(null);

	let catalogLook = 0;
	async function loadCatalog() {
		const look = ++catalogLook;
		const answer = await fetch(`/api/comments?tkey=${encodeURIComponent(tkey)}&sort=${sort}`)
			.then((response) => (response.ok ? (response.json() as Promise<{ comments: CatalogComment[]; problem?: string }>) : null))
			.catch(() => null);
		// (A slow answer about the title before, or in the other order.)
		if (look !== catalogLook) return;
		loading = false;
		problem = answer ? (answer.problem ?? '') : "Couldn't load.";
		// Seen by every Catalog user: flagged names masked as on the leaderboards (an older friends server doesn't).
		if (answer) comments = answer.comments.map((one) => ({ ...one, name: one.name && shownName(one) }));
	}

	/** Newest first here too; else as it came. */
	const webOrdered = $derived(sort === 'new' ? [...webComments].sort((a, b) => b.at - a.at) : webComments);
	/** What the other sites are asked. (As text: the same question isn't asked again.) */
	const webAsked = $derived(externalKind && new URLSearchParams({
		kind: externalKind, id: externalId, title, ...Object.fromEntries(Object.entries(externalMore).filter(([, value]) => value)) as Record<string, string>
	}).toString());
	let webLook = 0;
	async function loadWeb() {
		const look = ++webLook;
		webComments = [];
		webShown = 12;
		webLoading = Boolean(webAsked);
		if (!webAsked) return;
		const answer = await fetch(`/api/comments/web?${webAsked}`)
			.then((response) => (response.ok ? (response.json() as Promise<{ comments: WebReview[] }>) : null))
			.catch(() => null);
		if (look !== webLook) return;
		webLoading = false;
		webComments = answer?.comments ?? [];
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
		void tkey;
		void sort;
		if (near) void loadCatalog();
	});
	$effect(() => {
		void webAsked;
		if (near) void loadWeb();
	});

	async function submit() {
		const text = draft.trim();
		if (!text || posting) return;
		const about = tkey;
		posting = true;
		refused = '';
		const response = await fetch('/api/comments', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				tkey,
				body: text,
				parentId: replyTo?.id ?? null,
				rating: withRating ? userRating : null,
				spoiler,
				title,
				poster,
				href: href || location.pathname + location.search
			})
		}).catch(() => null);
		const answer = (await response?.json().catch(() => null)) as { error?: string } | null | undefined;
		posting = false;
		if (response?.ok) unsent.delete(about);
		// (Another title's page by now.)
		if (about !== tkey) return;
		if (response?.ok) {
			draft = '';
			spoiler = false;
			replyTo = null;
			await loadCatalog();
		} else refused = answer?.error ?? "Couldn't post the comment.";
	}

	async function vote(c: CatalogComment) {
		const now = (voted: boolean, votes: number) => (comments = comments.map((row) => (row.id === c.id ? { ...row, voted, votes } : row)));
		now(!c.voted, Math.max(0, c.votes + (c.voted ? -1 : 1)));
		const context = { id: c.id, title, poster: poster ?? '', href: href || location.pathname + location.search };
		if (!(await save('/api/comments', context, 'PATCH'))) now(c.voted, c.votes);
	}

	async function remove(c: CatalogComment) {
		if (!(await confirmAction({ title: 'Delete this comment?', confirmLabel: 'Delete' }))) return;
		if (!(await save(`/api/comments?id=${c.id}`, {}, 'DELETE'))) return;
		comments = comments.filter((row) => row.id !== c.id);
		if (replyTo?.id === c.id) replyTo = null;
	}

	function timeAgo(ms: number): string {
		const minutes = Math.floor(Math.max(0, Date.now() - ms) / 60_000);
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${minutes}m ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return `${hours}h ago`;
		const days = Math.floor(hours / 24);
		return days < 30 ? `${days}d ago` : shortDate(ms);
	}

	const shown = $derived(new Set(comments.map((c) => c.id)));
	// (One whose comment was deleted stands by itself.)
	const topLevel = $derived(comments.filter((c) => !c.parentId || !shown.has(c.parentId)));
	/** In the order they were said. */
	const repliesTo = (id: number) => comments.filter((c) => c.parentId === id).sort((a, b) => a.at - b.at);
	const LONG = 360;
</script>

{#snippet score(rating: number)}
	<span class="cs-score"><Icon name="star" size="1em" filled inline /> {rating}</span>
{/snippet}

<!-- What someone wrote; behind a button when it gives the story away. -->
{#snippet words(id: string | number, body: string, hidden: boolean)}
	{#if hidden && !opened[id]}
		<button type="button" class="cs-spoiler" onclick={() => (opened = { ...opened, [id]: true })}>Spoiler — click to reveal</button>
	{:else}
		<p class="cs-text" data-no-translate>{body}</p>
	{/if}
{/snippet}

{#snippet comment(c: CatalogComment, isReply: boolean)}
	{@const replies = isReply ? [] : repliesTo(c.id)}
	<li class="cs-item">
		<div class="cs-av"><Avatar id={c.account} name={c.name || 'You'} rev={c.avatar ?? 0} size={isReply ? 26 : compact ? 30 : 36} /></div>
		<div class="cs-body">
			<div class="cs-meta">
				{#if c.name}<strong class="cs-name" data-no-translate>{c.name}</strong>{:else}<strong class="cs-name">You</strong>{/if}
				{#if c.id < 0}
					<span class="cs-badge web">Only on this computer</span>
				{:else}
					<span class="cs-badge catalog" title="Catalog member"><Icon name="star" size="1em" filled inline /> Catalog</span>
				{/if}
				{#if c.rating}{@render score(c.rating)}{/if}
				<span class="cs-time">{timeAgo(c.at)}</span>
			</div>
			{@render words(c.id, c.body, c.spoiler)}
			<div class="cs-actions">
				<button type="button" class="cs-act" class:voted={c.voted} aria-pressed={c.voted} title="Upvote" onclick={() => void vote(c)}>
					<Icon name="arrow-up" size="1.1em" /> <span>{c.votes}</span>
				</button>
				{#if !isReply}
					<button type="button" class="cs-act" onclick={() => { replyTo = c; composerEl?.focus(); }}>Reply</button>
				{/if}
				{#if c.mine}
					<button type="button" class="cs-act danger" onclick={() => void remove(c)}>Delete</button>
				{/if}
			</div>
			{#if replies.length}
				<ul class="cs-replies">
					{#each replies as reply (reply.id)}{@render comment(reply, true)}{/each}
				</ul>
			{/if}
		</div>
	</li>
{/snippet}

<!-- Someone on another site. -->
{#snippet fromWeb(w: WebReview, isReply: boolean)}
	{@const hidden = w.spoiler && !opened[w.id]}
	{@const long = w.body.length > LONG}
	{@const all = opened[`whole:${w.id}`]}
	<li class="cs-item">
		<div class="cs-av"><Avatar id={w.author} name={w.author} src={w.avatar ?? ''} size={isReply ? 26 : compact ? 30 : 36} /></div>
		<div class="cs-body">
			<div class="cs-meta">
				<strong class="cs-name" data-no-translate>{w.author}</strong>
				{#if !isReply}<span class="cs-badge web">{w.source}</span>{/if}
				{#if w.rating}<span class="cs-score"><Icon name="star" size="1em" filled inline /> {w.rating}/10</span>{/if}
				{#if w.votes}<span class="cs-score"><Icon name="arrow-up" size="1em" inline /> {w.votes}</span>{/if}
				{#if w.at}<span class="cs-time">{timeAgo(w.at)}</span>{/if}
			</div>
			{@render words(w.id, long && !all ? `${w.body.slice(0, LONG)}…` : w.body, w.spoiler)}
			{#if (long && !hidden) || (w.url && !isReply)}
				<div class="cs-actions">
					{#if long && !hidden}
						<button type="button" class="cs-act" onclick={() => (opened = { ...opened, [`whole:${w.id}`]: !all })}>
							{all ? 'Show less' : 'Read more'}
						</button>
					{/if}
					{#if w.url && !isReply}
						<a class="cs-site-btn" href={w.url} target="_blank" rel="noopener noreferrer">
							View on {w.source} <Icon name="external-link" size="1em" inline />
						</a>
					{/if}
				</div>
			{/if}
			{#if w.replies?.length}
				<ul class="cs-replies">
					{#each w.replies as reply (reply.id)}{@render fromWeb(reply, true)}{/each}
				</ul>
			{/if}
		</div>
	</li>
{/snippet}

<section class="comments-shell" class:compact aria-label="Comments" use:whenNear={() => (near = true)}>
	<header class="cs-header">
		<div class="cs-title-group">
			{#if !compact}<h3>Comments</h3>{/if}
			<span class="cs-total">{comments.length + webComments.length}</span>
		</div>
		<div class="cs-sort" role="group" aria-label="Sort comments">
			<button type="button" class:on={sort === 'top'} onclick={() => (sort = 'top')}>Top</button>
			<button type="button" class:on={sort === 'new'} onclick={() => (sort = 'new')}>Newest</button>
		</div>
	</header>

	{#if userRating}
		<div class="cs-prompt">
			<span>You rated this <strong><Icon name="star" size="1em" filled inline /> {userRating}</strong></span>
		</div>
	{/if}

	<form class="cs-composer" onsubmit={(e) => { e.preventDefault(); void submit(); }}>
		<div class="cs-compose-row">
			<div class="cs-av"><Avatar id={me?.id ?? ''} name={me?.name || 'You'} rev={me?.avatar ?? 0} size={compact ? 30 : 36} /></div>
			<div class="cs-compose-box">
				{#if replyTo}
					<div class="cs-reply-banner">
						<span>Replying to <strong data-no-translate>{replyTo.name || 'You'}</strong></span>
						<button type="button" onclick={() => (replyTo = null)} aria-label="Cancel reply"><Icon name="x" size={14} /></button>
					</div>
				{/if}
				<textarea
					bind:this={composerEl}
					bind:value={draft}
					oninput={() => unsent.set(tkey, draft)}
					rows={1}
					maxlength="1200"
					placeholder={replyTo?.name ? `Reply to ${replyTo.name}…` : 'Add a comment…'}
					onkeydown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void submit(); } }}
				></textarea>
				<div class="cs-compose-bar">
					<div class="cs-compose-toggles">
						<button type="button" class="cs-chip" class:on={spoiler} aria-pressed={spoiler} onclick={() => (spoiler = !spoiler)}>Spoiler</button>
						{#if userRating}
							<button type="button" class="cs-chip" class:on={withRating} aria-pressed={withRating} onclick={() => (withRating = !withRating)}>
								<Icon name="star" size="1em" filled inline /> {userRating}
							</button>
						{/if}
					</div>
					<button type="submit" class="cs-post-btn" disabled={!draft.trim() || posting}>
						{posting ? 'Posting…' : replyTo ? 'Reply' : 'Post'}
					</button>
				</div>
			</div>
		</div>
		{#if refused}<p class="cs-err">{refused}</p>{/if}
	</form>

	{#if problem}
		<p class="cs-muted">{problem} <button type="button" class="cs-act" onclick={() => void loadCatalog()}>Try again</button></p>
	{/if}
	{#if topLevel.length}
		<ul class="cs-feed">
			{#each topLevel as c (c.id)}{@render comment(c, false)}{/each}
		</ul>
	{:else if loading}
		<p class="cs-muted">Loading comments…</p>
	{:else if !problem && !webComments.length && !webLoading}
		<p class="cs-muted">No comments yet.</p>
	{/if}

	{#if webLoading || webComments.length}
		<div class="cs-divider"><span>From the web</span></div>
		{#if webLoading}
			<p class="cs-muted">Loading comments…</p>
		{:else}
			<ul class="cs-feed web-feed">
				{#each webOrdered.slice(0, webShown) as w (w.id)}{@render fromWeb(w, false)}{/each}
			</ul>
			{#if webComments.length > webShown}
				<button type="button" class="cs-more-btn" onclick={() => (webShown += 15)}>
					Show more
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
	.cs-av {
		flex: none;
		padding-top: 2px;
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
		color: var(--accent-ink);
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
