import { currentProfile, MAIN_PROFILE } from '../profile';

/**
 * What to read FROM for the library of whoever is watching: the library itself for its owner, and for
 * someone else in the house their own list in the same columns (it keeps no ratings, notes or scores).
 *
 * Their ids are below zero in here, so tags and casts kept under the library's own numbers never count as
 * theirs: select `abs(id) AS id`, which is right for both. A page with such an id opens the title's own
 * page (routes/entry/[id]).
 */
export function libraryTable(): string {
	const profile = currentProfile();
	if (profile === MAIN_PROFILE) return 'entries';
	return `(
		SELECT -p.id AS id, p.title, p.year, p.status, p.last_season, p.last_episode, p.poster_url, p.overview, p.source, p.source_id,
			p.updated_at, p.updated_at AS created_at, 0 AS rewatches, 0 AS favorite,
			coalesce((SELECT id FROM categories WHERE slug = p.category), (SELECT id FROM categories ORDER BY sort_order LIMIT 1)) AS category_id,
			${NOT_KEPT.map((column) => `NULL AS ${column}`).join(', ')}
		FROM profile_titles p WHERE p.profile = ${Number(profile)}
	)`;
}

/** The library's columns that only its owner has. */
const NOT_KEPT = [
	'rating', 'notes', 'other_titles', 'started_on', 'finished_on', 'episodes_total', 'runtime_minutes', 'external_rating', 'external_votes',
	'imdb_rating', 'rt_score', 'metascore', 'box_office'
];
