/**
 * The PIN, with a wait after five wrong ones: 30 seconds, then a minute, two, four… up to 15 minutes.
 * Without it, anyone on the Wi-Fi could run through all 10,000 four-digit PINs. Every place that takes a
 * PIN (the sign-in page, locked notes, the Roku) asks `tryPin`, never `checkPin`.
 *
 * Every other device counts as one, because a device can give itself a new address whenever it likes. The
 * computer Catalog runs on counts by itself, so nobody on the Wi-Fi can keep its owner out. A device that's
 * signed in already isn't asked for the PIN, so a wait never stops it.
 */
import type { Cookies } from '@sveltejs/kit';
import { checkPin, sessionToken } from './settings';
import { onThisComputer } from './profile';

const TRIES = 5;
const FIRST_WAIT = 30_000;
const LONGEST_WAIT = 15 * 60_000;
/** This long without a wrong PIN, and it starts from nothing again. */
const FORGET = 60 * 60_000;

type Count = { wrong: number; waits: number; until: number; last: number };
const counts: Record<'here' | 'elsewhere', Count> = {
	here: { wrong: 0, waits: 0, until: 0, last: 0 },
	elsewhere: { wrong: 0, waits: 0, until: 0, last: 0 }
};

type Asking = { request: Request; getClientAddress: () => string };

const countFor = (asking: Asking): Count => counts[onThisComputer(asking) ? 'here' : 'elsewhere'];

const secondsLeft = (count: Count) => Math.max(0, Math.ceil((count.until - Date.now()) / 1000));

/** How many seconds until a PIN can be tried again (0: now). */
export const pinWait = (asking: Asking): number => secondsLeft(countFor(asking));

/** This device knows the PIN: it isn't asked again. */
export const staySignedIn = (cookies: Cookies): void =>
	cookies.set('catalog_auth', sessionToken(), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		// Catalog runs over plain http on your own network, so a "Secure"
		// cookie would be thrown away by the browser the moment it arrived —
		// which looks exactly like the PIN being wrong, over and over.
		secure: false,
		// A year: this is your own device, you should not have to keep doing this.
		maxAge: 60 * 60 * 24 * 365
	});

/** Whether it's the PIN. While there's a wait, even the right one is refused, and not counted. */
export function tryPin(pin: string, asking: Asking): boolean {
	const count = countFor(asking);
	if (secondsLeft(count)) return false;

	const now = Date.now();
	if (now - Math.max(count.last, count.until) > FORGET) count.wrong = count.waits = 0;

	if (checkPin(pin)) {
		count.wrong = count.waits = 0;
		return true;
	}

	count.last = now;
	if (++count.wrong >= TRIES) {
		count.until = now + Math.min(FIRST_WAIT * 2 ** count.waits, LONGEST_WAIT);
		count.waits++;
		count.wrong = 0;
	}
	return false;
}
