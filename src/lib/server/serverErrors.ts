/**
 * Errors nothing caught in this server. Node ends the whole program at the first one: on 2026-12-14, four
 * hours into an inventory, one background lookup among some 14,000 failed that way. The server was gone,
 * and Catalog's window stayed open with nothing behind it.
 *
 * Now each is written down and the server carries on. The desktop app keeps them with its own in
 * main-errors.log (diagnostics show it, and new ones go out as a problem report). If the server does
 * stop, the desktop app starts it again (electron/main.cjs).
 */
import { db } from './db';
import { keepAtMost } from './keepAtMost';

/** An error thrown this soon after starting (seconds) ends the server as it always did. A failed lookup doesn't: there may be no internet yet. */
const STARTING = 15;
/** More than this many in a minute isn't one lookup gone wrong: better a fresh server. */
const MOST = 50;
/** The same one is written down once in this long. */
const AGAIN = 10 * 60_000;

const written = new Map<string, number>();
let minute = 0;
let count = 0;

function caught(thrown: boolean, error: unknown): void {
	const text = `${thrown ? 'Nothing caught' : 'Nobody waited for'}: ${String((error as Error | null)?.stack ?? error).split('\n').slice(0, 8).join(' | ')}`;
	const now = Date.now();
	if (now - minute > 60_000) {
		minute = now;
		count = 0;
	}
	// ('listen': the port is still taken, as just after an update. The desktop app tries again in a moment.)
	if ((thrown && process.uptime() < STARTING) || (error as NodeJS.ErrnoException | null)?.syscall === 'listen' || ++count > MOST) {
		console.error(text);
		process.exit(1);
	}
	// Thrown halfway through a change to the library: undone, or every change after it would wait on it.
	try {
		if (db.isTransaction) db.exec('ROLLBACK');
	} catch {}
	const key = text.slice(0, 300);
	if (now - (written.get(key) ?? 0) < AGAIN) return;
	written.set(key, now);
	keepAtMost(written, 100);
	console.error(text);
	try {
		process.send?.({ type: 'server-error', text });
	} catch {}
}

export function keepGoingOnErrors(): void {
	process.on('unhandledRejection', (error) => caught(false, error));
	process.on('uncaughtException', (error) => caught(true, error));
}
