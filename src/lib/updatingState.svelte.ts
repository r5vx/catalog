/**
 * Shown in Catalog's own window the moment an update is started: Catalog then closes, the
 * installer runs without a window, and the new version opens by itself (~15 s on the owner's
 * computer). A separate Updating window, started as Catalog closed, never showed in two real
 * updates (4.11.0 → 4.11.1, 2026-12-05), so the notice is given here instead, before it closes.
 */
export const updating = $state<{ version: string | null }>({ version: null });

export function showUpdating(version: string | null | undefined) {
	updating.version = version ?? '';
}
