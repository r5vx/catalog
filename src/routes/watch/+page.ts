/**
 * The player's code comes with this page and no other: with hls.js it's two thirds of all that Catalog needs to
 * start (870 of 1,290 KB, 2026-12-23), and every page used to wait for it. The root layout draws it
 * (routes/+layout.svelte), and fetches this ahead once a page has settled, so the first film still opens at once.
 */
import WatchPlayer from '$lib/WatchPlayer.svelte';

export const load = () => ({ WatchPlayer });
