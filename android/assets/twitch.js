// Twitch can render independent display ad slots outside the player. In-video/stitched ads
// are handled on desktop by vaft (android/assets/twitch-vaft.js, injected at document-start).
(() => {
	if (location.protocol !== 'https:' || !/(^|\.)twitch\.tv$/.test(location.hostname) || window.__catalogTwitch) return;
	window.__catalogTwitch = true;

	const displaySlot = '.stream-display-ad__wrapper,[data-test-selector="sda-wrapper"],[data-a-target="directory-card-ad-slot"],[data-a-target="directory-banner-ad-slot"],[data-a-target="frontpage-headliner"],iframe[title="Display Ad"],#directory-rectangle,iframe[src*=".amazon-adsystem.com/"]';
	const style = document.createElement('style');
	style.textContent = displaySlot + ',[data-catalog-display-ad] { display:none !important }';
	const styleRoot = document.head || document.documentElement;
	if (styleRoot) styleRoot.append(style);
	else document.addEventListener('DOMContentLoaded', () => (document.head || document.documentElement)?.append(style), { once:true });

	let frame = 0;
	function update() {
		frame = 0;
		const displayAds = new Set();
		// Some home carousels put a countdown and call to action in an otherwise unlabeled card.
		if (location.pathname === '/') for (const action of document.querySelectorAll('main a,main button')) {
			if (!/^learn more$/i.test(action.textContent.trim())) continue;
			let card = action.parentElement;
			for (let depth = 0; card && depth < 6 && !card.matches('main,body'); depth++, card = card.parentElement) {
				if (card.querySelector('[data-a-target="preview-card-title-link"],a[href*="/directory/"],[data-a-target="video-player"]')) break;
				if (/\bAd\s*\d{1,2}:\d{2}(?!\d)/i.test(card.textContent) && !/\bLIVE\b/.test(card.textContent)) {
					displayAds.add(card);
					break;
				}
			}
		}
		for (const card of document.querySelectorAll('[data-catalog-display-ad]')) {
			if (!displayAds.has(card)) card.removeAttribute('data-catalog-display-ad');
		}
		for (const card of displayAds) card.setAttribute('data-catalog-display-ad', '');
	}
	function schedule() { if (!frame) frame = requestAnimationFrame(update); }
	const relevant = displaySlot + ',[data-catalog-display-ad]';
	const adText = /learn more|\bAd\s*\d{1,2}:\d{2}/i;
	new MutationObserver(records => {
		for (const record of records) {
			if (record.type === 'attributes' && record.target.matches(relevant)) return schedule();
			if (record.target.parentElement?.closest('[data-catalog-display-ad]')) return schedule();
			for (const node of [...record.addedNodes, ...record.removedNodes]) {
				if (node.nodeType === 1 && (node.matches(relevant) || node.querySelector(relevant))) return schedule();
				if (location.pathname === '/' && adText.test(node.textContent || '')) return schedule();
			}
			if (record.type === 'characterData' && location.pathname === '/' && adText.test(record.target.data)) return schedule();
		}
	}).observe(document.documentElement || document, {childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:['hidden','data-a-target','data-test-selector','class']});
	update();
})();
