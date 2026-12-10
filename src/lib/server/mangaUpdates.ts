import { continueReading } from '$lib/server/mangaProgress';

/**
 * Manga with a new chapter in the last two weeks, from what you're reading (MangaDex's last update),
 * added to Home's Updates. Shared by the computer's Home (/new) and the TV's (/tv/new), so a new
 * chapter shows on both (2026-12-10: the TV's had none).
 */
type Reading = Awaited<ReturnType<typeof continueReading>>;

export function withMangaUpdates<T extends { out: unknown[] }>(yours: Promise<T>, reading: Promise<Reading> = continueReading()): Promise<T> {
	return Promise.all([yours, reading]).then(async ([found, list]) => {
		const checked = await Promise.all(
			list.slice(0, 6).map(async (item) => {
				try {
					const q = encodeURIComponent(item.title);
					const res = await fetch(`https://api.mangadex.org/manga?title=${q}&limit=1&order[followedCount]=desc`, {
						headers: { 'user-agent': 'Catalog/4.14' },
						signal: AbortSignal.timeout(3000)
					});
					if (!res.ok) return null;
					const j = (await res.json()) as { data?: { id: string; attributes?: { lastChapter?: string; updatedAt?: string } }[] };
					const hit = j.data?.[0];
					const updated = hit?.attributes?.updatedAt;
					if (!hit || !updated) return null;
					if ((Date.now() - Date.parse(updated)) / 86_400_000 > 14) return null;
					const lastCh = hit.attributes?.lastChapter;
					return {
						key: `manga-upd:${item.title}:${hit.id}`,
						title: item.title,
						what: lastCh ? `Chapter ${lastCh} · Manga` : 'New chapter · Manga',
						date: updated.slice(0, 10),
						href: item.href,
						// The TV's cards show `poster`, the computer's `backdrop`.
						poster: item.cover ?? null,
						backdrop: item.cover ?? null
					};
				} catch {
					return null;
				}
			})
		);
		const manga = checked.filter((hit) => hit !== null);
		return { ...found, out: [...found.out, ...manga] };
	});
}
