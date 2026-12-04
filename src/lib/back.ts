/**
 * Where a page should send you back to.
 *
 * Carried as a `?back=` path rather than an id, because the chain is now
 * film -> actor -> film -> actor and each hop is a different kind of page.
 * Only our own paths are accepted: anything else, and a crafted link could
 * bounce someone off the app.
 */
export function safeBack(raw: string | null): string | null {
	if (!raw) return null;
	if (!raw.startsWith('/') || raw.startsWith('//')) return null;
	return raw;
}

/**
 * `href` with `back` added. An address that already has a query (a Continue Watching card's
 * /watch?title=…&year=2016) gets `&back=`: with a second `?`, Home's Sing card asked for the year
 * "2016?back=/new" and the player said the title was unavailable (owner, 2026-12-03).
 */
export const withBack = (href: string, back: string) =>
	`${href}${href.includes('?') ? '&' : '?'}back=${encodeURIComponent(back)}`;
