// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Notes belong to the owner profile, on the computer or on a device that picked it. */
			notesAllowed?: boolean;
		}
		// interface PageData {}
		interface PageState {
			/** The page it was opened from, for the Back link (src/lib/BackBar.svelte). */
			returnTo?: string;
			/** What the player has gone on to since it was opened, as its address would say (`?…`; src/lib/keptPlayer.svelte.ts). */
			watching?: string;
			/** The TV's spare step in the history (routes/tv/+layout.svelte). */
			tvGuard?: boolean;
		}
		// interface Platform {}
	}
}

export {};
