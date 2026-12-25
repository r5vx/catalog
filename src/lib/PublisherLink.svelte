<script lang="ts">
	import { catalogDesktop } from './youtubeDevice';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import { copyText } from '$lib/copyText.svelte';
	let { path, label }: { path:string; label:string } = $props();
	const href = $derived('https://www.youtube.com/' + path);
	let failed = $state(false);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);
	async function openCatalog() {
		failed = false;
		try {
			if (catalogDesktop(navigator.userAgent)) {
				const response = await fetch('/api/desktop/youtube?channel=' + encodeURIComponent(path), {method:'POST'});
				failed = !response.ok;
			} else {
				window.open(href, '_blank', 'noopener,noreferrer');
			}
		} catch { failed = true; }
	}
	function open(e:MouseEvent) {
		if (!catalogDesktop(navigator.userAgent) || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
		e.preventDefault();
		void openCatalog();
	}
	function showMenu(event: MouseEvent) {
		menuItems = [
			{ label: "Open in Catalog's YouTube", run: () => void openCatalog() },
			{ label: 'Open in browser', run: () => window.open(href, '_blank', 'noopener,noreferrer') },
			{ label: 'Copy link', run: () => void copyText(href) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>
<a {href} onclick={open} oncontextmenu={showMenu} target="_blank" rel="noopener noreferrer" data-tv-item>{label}</a>
{#if failed}<span role="status">Couldn’t open the YouTube tab. <a {href} rel="noopener noreferrer" target="_blank">Open in browser</a></span>{/if}
{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}
