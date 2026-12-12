/**
 * Seeing a background whole (owner, 2026-12-11: "add a preview full background thing somewhere so
 * the user can see it fully"): Settings → Personalization's Preview on a Catalog theme or on your
 * own background. The root layout hides the pages, shows the theme's moving background (or your
 * picture or video) on the whole window, and puts the theme back on Close, Esc or a click.
 */
export const scenePreview = $state<{ active: boolean; theme: string | null; label: string }>({ active: false, theme: null, label: '' });

/** Shows `theme`'s background on the whole window, or your own background when `theme` is null. */
export function openScenePreview(theme: string | null, label: string) {
	scenePreview.theme = theme;
	scenePreview.label = label;
	scenePreview.active = true;
}

export function closeScenePreview() {
	scenePreview.active = false;
	scenePreview.theme = null;
}
