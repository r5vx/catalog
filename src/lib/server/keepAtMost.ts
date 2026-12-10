/**
 * Keeps a cache Map to its newest `max` entries (a Map remembers the order things went in).
 *
 * The inventory scan asks Plex, Pluto TV, Xumo, Tubi and the Internet Archive about half a million
 * titles a night. Their search caches never let go of an answer, so its helper server grew to 4 GB
 * and ran out of memory 5 hours in (2026-12-10). Everyday use asks about a few hundred titles, so a
 * few thousand kept is plenty.
 */
export function keepAtMost<K, V>(map: Map<K, V>, max = 3000): void {
	if (map.size <= max) return;
	let extra = map.size - max;
	for (const key of map.keys()) {
		if (extra-- <= 0) break;
		map.delete(key);
	}
}
