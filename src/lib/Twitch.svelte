<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import Chevron from '$lib/Chevron.svelte';
	import { onMount, untrack } from 'svelte';
	import BackBar from './BackBar.svelte';
	import NoAdsMark from './NoAdsMark.svelte';
	import { tellPhoneApp } from './phoneApp';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import { copyText } from '$lib/copyText.svelte';

	/**
	 * Twitch from the sidebar, laid out like the YouTube page (src/routes/youtube/+page.svelte): a
	 * drifting wall of what's live behind one big button. The desktop app opens Twitch's own website
	 * in tabs inside Catalog or in its own window, signed in separately for each Catalog profile
	 * (persist:twitch-<profile>). On desktop vaft (android/assets/twitch-vaft.js) blocks
	 * in-video ads; android/assets/twitch.js hides display-ad slots.
	 */
	let { profile, thumbs: first = [], tv = false }: { profile: number; thumbs?: string[]; tv?: boolean } = $props();
	let desktop = $state(false), ready = $state(false), detached = $state(false), problem = $state('');
	let inside = $state(true);
	const preference = () => `catalog:twitch-inside:${profile}`;

	function setInside(on: boolean) {
		inside = on;
		try { localStorage.setItem(preference(), String(on)); } catch {}
	}
	let tabs = $state<{id:number; title:string; loading:boolean}[]>([]);
	let active = $state(0), sequence = 0;
	let at = $state<{x:number;y:number} | null>(null), items = $state<MenuItem[]>([]);
	type Guest = HTMLElement & { canGoBack(): boolean; goBack(): void; canGoForward(): boolean; goForward(): void; reload(): void; getURL(): string; executeJavaScript(code: string, userGesture?: boolean): Promise<unknown> };
	const views = new Map<number, Guest>();
	const pending = new Map<number, string>();

	function add(url = 'https://www.twitch.tv/') {
		active = ++sequence;
		pending.set(active, url);
		tabs.push({ id: active, title: 'Twitch', loading: true });
	}
	function close(id:number) {
		const index = tabs.findIndex(tab => tab.id === id);
		tabs = tabs.filter(tab => tab.id !== id);
		if (id === active) active = tabs[Math.min(index, tabs.length - 1)]?.id ?? 0;
		if (!tabs.length && detached) window.close();
	}
	function options(e:MouseEvent, id:number) {
		const url = () => views.get(id)?.getURL() || 'https://www.twitch.tv/';
		items = [
			{ label:'New Twitch tab', run:() => add() },
			{ label:'Duplicate tab', run:() => add(url()) },
			{ label:'Reload tab', run:() => views.get(id)?.reload() },
			{ label:'Copy page link', run:() => void copyText(url()) },
			{ label:'Close other tabs', run:() => { tabs = tabs.filter(t => t.id === id); active = id; } },
			{ label:'Close tab', run:() => close(id) }
		];
		at = menuAt(e, items.length);
	}
	function guest(host:HTMLElement, id:number) {
		const view = document.createElement('webview') as Guest;
		view.setAttribute('partition', 'persist:twitch-' + profile);
		view.setAttribute('src', pending.get(id) ?? 'https://www.twitch.tv/');
		pending.delete(id);
		view.style.cssText = 'display:flex;flex:1;min-height:0;min-width:0';
		const tab = () => tabs.find(t => t.id === id);
		view.addEventListener('page-title-updated', e => {
			const t = tab();
			if (t) t.title = (e as Event & {title:string}).title?.replace(/\s*[-–]\s*Twitch$/, '') || 'Twitch';
		});
		view.addEventListener('did-start-loading', () => { const t = tab(); if (t) t.loading = true; });
		view.addEventListener('did-stop-loading', () => { const t = tab(); if (t) t.loading = false; });
		views.set(id, view);
		host.append(view);
		return { destroy() { views.delete(id); view.remove(); } };
	}
	/** Turn Twitch's own playing video into Chromium's native PiP window. */
	function toggleGuestPiP() {
		const view = views.get(active);
		if (!view) return;
		const script = `(() => {
			const video = [...document.querySelectorAll('video')].find(v => !v.paused && v.readyState > 0) || document.querySelector('video');
			if (!video) return false;
			if (document.pictureInPictureElement) return document.exitPictureInPicture().then(() => false).catch(() => false);
			if (typeof video.requestPictureInPicture !== 'function') return false;
			return video.requestPictureInPicture().then(() => true).catch(() => false);
		})()`;
		void view.executeJavaScript(script, true).catch(() => {});
	}
	function open() {
		if (desktop) {
			if (inside) add();
			else if (!window.open('/twitch?window=1', '_blank')) {
				// A blocked popup used to make the button do nothing. Keep Twitch usable inside.
				setInside(true);
				add();
			}
			return;
		}
		const tv = (window as Window & { CatalogTV?: { openTwitch?(id: number): boolean } }).CatalogTV;
		if (tv?.openTwitch?.(profile)) return;
		if (/CatalogPhone\/2\b/.test(navigator.userAgent) && tellPhoneApp(`twitch:${profile}`)) return;
		problem = 'Open Twitch in the Catalog desktop app, updated iPhone app, or Catalog TV app on Android 9 or later.';
	}

	// The wall: tilted columns of live previews drifting at their own speeds (api/twitch/wall).
	const COLUMNS = 7, PER_COLUMN = 10;
	let thumbs = $state<string[]>(untrack(() => first));
	const columns = $derived(Array.from({ length: COLUMNS }, (_, c) =>
		Array.from({ length: PER_COLUMN }, (_, r) => (thumbs.length ? thumbs[(c * PER_COLUMN + r) % thumbs.length] : null))));

	onMount(() => {
		desktop = /Electron\//.test(navigator.userAgent);
		try { inside = localStorage.getItem(preference()) !== 'false'; } catch {}
		detached = desktop && location.search === '?window=1';
		if (detached) add();
		ready = true;
		if (!detached) fetch('/api/twitch/wall').then(r => (r.ok ? r.json() : null)).then(a => { if (a?.thumbs?.length) thumbs = a.thumbs; }).catch(() => {});
	});
</script>
<svelte:head><title>Twitch · Catalog</title></svelte:head>
{#if !tabs.length}
	{#if !tv}<BackBar />{/if}
	<section class="stage">
		<div class="wall" aria-hidden="true">
			{#each columns as column, c (c)}
				<div class="column" style:--speed="{70 + ((c * 17) % 5) * 9}s" class:down={c % 2 === 1}>
					{#each [...column, ...column] as thumb, i (i)}
						<span class="tile">{#if thumb}<img src={thumb} alt="" onload={(e) => e.currentTarget.classList.add('in')} /><i class="live">LIVE</i>{/if}</span>
					{/each}
				</div>
			{/each}
		</div>
		<div class="shade" aria-hidden="true"></div>
		<div class="middle" data-tv-row>
			<button type="button" class="open" data-tv-item disabled={!ready} onclick={open}>
				<svg class="mark" viewBox="0 0 2400 2800" aria-hidden="true"><polygon fill="#fff" points="2200,1300 1800,1700 1400,1700 1050,2050 1050,1700 600,1700 600,200 2200,200"/><path fill="#9146ff" d="M500 0 0 500v1800h600v500l500-500h400l900-900V0H500zm1700 1300-400 400h-400l-350 350v-350H600V200h1600v1100z"/><path fill="#9146ff" d="M1700 550h200v600h-200zM1150 550h200v600h-200z"/></svg>
				<span class="open-words">Open Twitch</span>
				<span class="no-ads"><NoAdsMark />No ads</span>
			</button>
			{#if desktop}
				<label class="window">
					<input type="checkbox" role="switch" checked={inside} onchange={(event) => setInside(event.currentTarget.checked)} />
					<span class="track" aria-hidden="true"></span>
					<span><strong>Open inside Catalog</strong><br />{inside ? 'Opens in Catalog' : 'Opens in its own window'}</span>
				</label>
			{/if}
			<ul class="perks">
				<li><strong>Chat, follows & menus</strong><span>Twitch's full website, not a cut-down player</span></li>
				<li><strong>This profile's sign-in</strong><span>Each Catalog profile keeps its own Twitch account</span></li>
				{#if desktop}<li><strong>Several streams</strong><span>Open more in tabs, or right-click a tab</span></li>{/if}
			</ul>
			{#if problem}<p class="problem" role="status">{problem}</p>{/if}
		</div>
	</section>
{:else}
	<section class="workspace" class:detached>
		<nav aria-label="Twitch streams">
			<span class="brand" aria-hidden="true"><svg class="small" viewBox="0 0 2400 2800" aria-hidden="true"><polygon fill="#fff" points="2200,1300 1800,1700 1400,1700 1050,2050 1050,1700 600,1700 600,200 2200,200"/><path fill="#9146ff" d="M500 0 0 500v1800h600v500l500-500h400l900-900V0H500zm1700 1300-400 400h-400l-350 350v-350H600V200h1600v1100z"/><path fill="#9146ff" d="M1700 550h200v600h-200zM1150 550h200v600h-200z"/></svg></span>
			<div class="tabs" role="tablist">
				{#each tabs as tab (tab.id)}
					<span class="tab" class:chosen={active === tab.id}>
						<button role="tab" aria-selected={active === tab.id} class="name" title={tab.title} onclick={() => active = tab.id} oncontextmenu={e => options(e, tab.id)}>
							<i class="dot" class:busy={tab.loading} aria-hidden="true"></i>{tab.title}
						</button>
						<button class="x" aria-label={'Close ' + tab.title} onclick={() => close(tab.id)}><Icon name="x" size={14} /></button>
					</span>
				{/each}
				<button class="plus" aria-label="New Twitch tab" title="New tab" onclick={() => add()}><Icon name="plus" size={16} /></button>
			</div>
			<div class="tools">
				<button aria-label="Back" title="Back" onclick={() => { const v = views.get(active); if (v?.canGoBack()) v.goBack(); }}><Chevron dir="left" size={18} /></button>
				<button aria-label="Forward" title="Forward" onclick={() => { const v = views.get(active); if (v?.canGoForward()) v.goForward(); }}><Chevron dir="right" size={18} /></button>
				<button aria-label="Reload" title="Reload" onclick={() => views.get(active)?.reload()}><Icon name="refresh" size={16} /></button>
				<button aria-label="Picture in picture" title="Picture in picture" onclick={toggleGuestPiP}><Icon name="pip" size={16} /></button>

				<span class="badge"><NoAdsMark />No ads</span>
			</div>
		</nav>
		{#each tabs as tab (tab.id)}
			<div class="guest" hidden={tab.id !== active} use:guest={tab.id}></div>
		{/each}
	</section>
{/if}
{#if at}<ContextMenu {at} {items} close={() => at = null} />{/if}
<style>
	.stage { position:relative; display:grid; place-items:center; min-height:calc(100vh - 180px); border-radius:18px; overflow:hidden; background:var(--surface); border:1px solid var(--rule); isolation:isolate; }
	.wall { position:absolute; inset:-30% -20%; z-index:-2; display:flex; gap:18px; justify-content:center; align-items:flex-start; transform:rotate(-12deg); }
	.column { flex:0 0 clamp(150px,16vw,240px); display:flex; flex-direction:column; gap:18px; animation:drift var(--speed,80s) linear infinite; animation-play-state: var(--decor-play, running); }
	.column.down { animation-direction:reverse; margin-top:-60px; }
	@keyframes drift { from { transform:translateY(0); } to { transform:translateY(calc(-50% - 9px)); } }
	.tile { position:relative; flex:none; aspect-ratio:16/9; border-radius:12px; overflow:hidden; background:color-mix(in srgb,#9146ff 14%,var(--surface-2)); box-shadow:0 10px 30px -14px rgb(0 0 0 / 60%); }
	.tile img { display:block; width:100%; height:100%; object-fit:cover; opacity:0; filter:saturate(.85) brightness(.9); transition:opacity .2s ease; }
	.tile img:global(.in) { opacity:1; }
	.live { position:absolute; top:8px; left:8px; padding:1px 6px; border-radius:4px; background:#eb0400; color:#fff; font:700 .62rem/1.5 system-ui,sans-serif; font-style:normal; letter-spacing:.04em; }
	.shade { position:absolute; inset:0; z-index:-1; background:
		radial-gradient(ellipse 44% 50% at 50% 50%, var(--surface) 0%, color-mix(in srgb,var(--surface) 94%,transparent) 50%, color-mix(in srgb,var(--surface) 45%,transparent) 100%),
		linear-gradient(180deg, var(--surface) 0%, transparent 18%, transparent 82%, var(--surface) 100%),
		radial-gradient(circle at 50% 46%, rgb(145 70 255 / 22%), transparent 55%); }
	.middle { display:flex; flex-direction:column; align-items:center; gap:14px; padding:40px 20px; text-align:center; }
	.open { display:flex; flex-direction:column; align-items:center; gap:10px; padding:36px 56px 28px; border-radius:28px; border:1px solid color-mix(in srgb,#9146ff 40%,transparent); background:color-mix(in srgb,var(--surface) 70%,transparent); backdrop-filter:blur(14px); color:var(--ink); cursor:pointer; box-shadow:0 24px 60px -30px rgb(145 70 255 / 70%); transition:transform .15s ease, box-shadow .15s ease, border-color .15s ease; }
	.open:hover:not(:disabled), .open:focus-visible { transform:translateY(-2px) scale(1.02); border-color:#9146ff; box-shadow:0 30px 70px -28px rgb(145 70 255 / 90%); outline:none; }
	.open:disabled { opacity:.6; cursor:default; }
	.mark { width:112px; height:auto; filter:drop-shadow(0 10px 22px rgb(145 70 255 / 45%)); }
	.open-words { font-size:1.9rem; font-weight:800; letter-spacing:-.01em; }
	.no-ads, .badge { white-space:nowrap; display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border-radius:999px; background:color-mix(in srgb,#9146ff 16%,transparent); color:color-mix(in srgb,#9146ff 75%,var(--ink)); font-size:var(--text-sm); font-weight:700; }
	.no-ads { gap:8px; margin-top:-4px; padding:6px 14px 6px 10px; background:#7040c8; color:#fff; font-size:var(--text-md); font-weight:800; letter-spacing:.08em; text-transform:uppercase; box-shadow:0 6px 18px -6px #9146ff; }
	.no-ads :global(svg) { width:26px; height:auto; }
	.window { position:relative; display:flex; align-items:center; gap:14px; padding:14px 18px; border-radius:16px; border:1px solid var(--rule-firm); background:color-mix(in srgb,var(--surface) 70%,transparent); color:var(--ink); text-align:left; cursor:pointer; backdrop-filter:blur(12px); }
	.window input { position:absolute; opacity:0; width:1px; height:1px; }
	.track { position:relative; flex:none; width:44px; height:26px; border-radius:13px; background:var(--rule-firm); }
	.track::after { content:''; position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%; background:white; transition:transform .15s ease; }
	.window input:checked + .track { background:var(--accent); }
	.window input:checked + .track::after { transform:translateX(18px); }
	.window input:focus-visible + .track { outline:2px solid var(--accent); outline-offset:2px; }
	.perks { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,13rem); gap:10px; margin:8px 0 0; padding:0; list-style:none; }
	.perks li { display:flex; flex-direction:column; gap:3px; padding:12px 14px; border-radius:14px; border:1px solid color-mix(in srgb,var(--ink) 10%,transparent); background:color-mix(in srgb,var(--surface) 72%,transparent); backdrop-filter:blur(12px); text-align:left; }
	.perks strong { font-size:var(--text-md); } .perks span { color:var(--ink-soft); font-size:var(--text-xs); line-height:1.35; }
	.problem { max-width:28rem; color:var(--ink-soft); }
	.workspace { display:flex; flex-direction:column; height:94vh; border-radius:14px; overflow:hidden; border:1px solid var(--rule); background:#0e0e10; }
	.detached { position:fixed; inset:0; z-index:1000; height:100vh; border-radius:0; border:0; }
	nav { display:flex; align-items:center; gap:10px; padding:6px 8px 0; background:#18181b; color:#efeff1; }
	.brand :global(.small) { width:20px; height:auto; display:block; margin:0 4px 6px; }
	.tabs { display:flex; align-items:flex-end; gap:2px; flex:1; min-width:0; overflow-x:auto; scrollbar-width:thin; }
	.tab { display:flex; align-items:center; flex:0 1 220px; min-width:110px; border-radius:10px 10px 0 0; transition:background .12s; }
	.tab:hover { background:#26262c; }
	.tab.chosen { background:#0e0e10; box-shadow:inset 0 2px 0 #9146ff; }
	.tab button { border:0; background:none; color:inherit; cursor:pointer; }
	.name { display:flex; align-items:center; gap:8px; flex:1; min-width:0; padding:9px 4px 9px 12px; font-size:var(--text-sm); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left; }
	.dot { flex:none; width:8px; height:8px; border-radius:50%; background:#9146ff; }
	.dot.busy { background:transparent; border:2px solid #9146ff; border-right-color:transparent; animation:spin .8s linear infinite; }
	@keyframes spin { to { transform:rotate(360deg); } }
	.tab .x { padding:4px 9px; margin-right:4px; border-radius:6px; font-size:var(--text-md); line-height:1; color:#adadb8; }
	.tab .x:hover { background:#3a3a3d; color:#fff; }
	.plus { flex:none; width:30px; height:30px; margin:0 0 4px 4px; border-radius:8px; border:0; background:#26262c; color:#efeff1; font-size:var(--text-lg); cursor:pointer; }
	.plus:hover, .tools button:hover { background:#3a3a3d; }
	.tools { display:flex; align-items:center; gap:4px; padding-bottom:4px; }
	.tools button { width:30px; height:30px; border-radius:8px; border:0; background:transparent; color:#efeff1; font-size:var(--text-lg); cursor:pointer; }
	.badge { margin-left:6px; background:rgb(145 70 255 / 22%); color:#bf94ff; font-size:var(--text-xs); }
	.guest { display:flex; flex:1; min-height:0; } .guest[hidden] { display:none; }
	@media (max-width:760px) { .perks { grid-auto-flow:row; grid-auto-columns:auto; width:min(100%,22rem); } .open { padding:28px 34px 22px; } .mark { width:88px; } .open-words { font-size:1.5rem; } }
	@media (prefers-reduced-motion: reduce) { .column, .dot.busy { animation:none; } }
</style>
