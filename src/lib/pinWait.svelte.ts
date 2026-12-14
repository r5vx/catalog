/** "Too many wrong PINs", counting down on the sign-in page and on locked notes (server/pinTries.ts). */

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** `seconds`: how long the server said to wait when the page was drawn. */
export function pinCountdown(seconds: () => number) {
	let gone = $state(0);

	$effect(() => {
		if (!seconds()) return;
		const started = Date.now();
		const timer = setInterval(() => (gone = (Date.now() - started) / 1000), 250);
		return () => clearInterval(timer);
	});

	const left = $derived(Math.max(0, Math.ceil(seconds() - gone)));
	return {
		get left() {
			return left;
		},
		get text() {
			return `Too many wrong PINs. Try again in ${clock(left)}.`;
		}
	};
}
