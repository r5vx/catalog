import { db } from './db';
import { env } from '$env/dynamic/private';
import { readSettings } from './settings';

const tmdbKey = () => (readSettings().tmdbApiKey || env.TMDB_API_KEY || '').trim();

const DONE = 'anime-out-of-tv-shows';

/**
 * TMDB anime that were added before the anime detection existed end up
 * in the TV Shows category. This walks those entries once, shortly after
 * startup, checks the TMDB API for original_language, and moves the Japanese
 * animated ones to Anime where they belong.
 *
 * Once for each library (one_time_fixes), when TMDB answered for all of them. It ran every time Catalog
 * opened until 2026-12-14: an anime put under TV Shows by hand was moved back, and every other animated
 * show was asked about again.
 */
export function recategorizeAnime(): void {
	const key = tmdbKey();
	if (!key || db.prepare('SELECT 1 FROM one_time_fixes WHERE name = ?').get(DONE)) return;
	const done = () => db.prepare("INSERT OR IGNORE INTO one_time_fixes (name, done_at) VALUES (?, datetime('now'))").run(DONE);

	const tvCat = db.prepare("SELECT id FROM categories WHERE slug = 'tv'").get() as { id: number } | undefined;
	const animeCat = db.prepare("SELECT id FROM categories WHERE slug = 'anime'").get() as { id: number } | undefined;
	if (!tvCat || !animeCat) return;

	const candidates = db.prepare(`
		SELECT e.id, e.source_id
		FROM entries e
		JOIN entry_tags et ON et.entry_id = e.id
		JOIN tags t ON t.id = et.tag_id
		WHERE e.source = 'tmdb'
		  AND e.source_id LIKE 'tv:%'
		  AND e.category_id = ?
		  AND t.name = 'Animation'
		  AND t.kind = 'genre'
	`).all(tvCat.id) as { id: number; source_id: string }[];

	if (candidates.length === 0) {
		done();
		return;
	}

	const update = db.prepare('UPDATE entries SET category_id = ? WHERE id = ?');

	const doWork = async () => {
		let unanswered = 0;
		for (const entry of candidates) {
			const tmdbId = entry.source_id.replace('tv:', '');
			try {
				const url = new URL(`https://api.themoviedb.org/3/tv/${tmdbId}`);
				const init = key.startsWith('eyJ')
					? { headers: { Authorization: `Bearer ${key}` } }
					: (url.searchParams.set('api_key', key), {});

				const resp = await fetch(url, init);
				// (A 404 is an answer too: TMDB has taken that one off.)
				if (!resp.ok && resp.status !== 404) unanswered++;
				if (!resp.ok) continue;

				const data = await resp.json();
				if (data.original_language === 'ja') {
					update.run(animeCat.id, entry.id);
				}
			} catch {
				unanswered++;
			}
			await new Promise(r => setTimeout(r, 150));
		}
		if (!unanswered) done();
	};

	setTimeout(() => doWork().catch(() => {}), 5000);
}
