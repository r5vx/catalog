/**
 * When each site last failed to answer: offline, busy, or too slow. The sources' lookups come back empty
 * then, just as when a site hasn't got the title, and that was believed: Plex and Pluto TV "had nothing" for
 * two hours after one slow moment, and the inventory put a "no" down for a month (2026-12-14).
 */
const silent = new Map<string, number>();

export const noteNoAnswer = (site: string): void => void silent.set(site, Date.now());

/** Whether `site` failed to answer anyone since `since`: an empty lookup from then says nothing. */
export const noAnswerSince = (site: string, since: number): boolean => (silent.get(site) ?? 0) >= since;

/** Preserve rows collected before a deadline, but never treat the snapshot as
 * a complete listing. A late result can warm the provider's own cache. */
export async function waitForListing<T>(site: string, work: Promise<T>, wait: number): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<undefined>(resolve => {
		timer = setTimeout(() => {
			noteNoAnswer(site);
			resolve(undefined);
		}, wait);
	});
	try {
		return await Promise.race([work, deadline]);
	} catch {
		noteNoAnswer(site);
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}
