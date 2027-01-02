import { db, plainAll, together } from './index';
import type { DerivedTag } from '../metadata/details';

export type TagOption = { id: number; name: string; kind: string; count: number };

/** Replace an entry's tags with the given set. `preserveAnime` keeps AniList's `tag` entries (a TMDB refresh mustn't wipe them). */
export function setTags(entryId: number, tags: DerivedTag[], preserveAnime = false): void {
	together(() => replaceTags(entryId, tags, preserveAnime));
}

/** Add tags without removing any it already has. */
export function addTags(entryId: number, tags: DerivedTag[]): void {
	if (!tags.length) return;
	together(() => linkTags(entryId, tags));
}

function linkTags(entryId: number, tags: DerivedTag[]): void {
	const findTag = db.prepare('SELECT id FROM tags WHERE name = ?');
	const addTag = db.prepare('INSERT INTO tags (name, kind) VALUES (?, ?)');
	const link = db.prepare('INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');

	for (const tag of tags) {
		const name = tag.name.trim();
		if (!name) continue;

		const existing = findTag.get(name) as { id: number } | undefined;
		const id = existing?.id ?? Number(addTag.run(name, tag.kind).lastInsertRowid);
		link.run(entryId, id);
	}
}

function replaceTags(entryId: number, tags: DerivedTag[], preserveAnime = false): void {
	const kept = preserveAnime
		? (db
				.prepare("SELECT et.tag_id AS id FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ? AND t.kind = 'tag'")
				.all(entryId) as { id: number }[]).map((row) => row.id)
		: [];
	db.prepare('DELETE FROM entry_tags WHERE entry_id = ?').run(entryId);
	linkTags(entryId, tags);
	if (kept.length) {
		const link = db.prepare('INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');
		for (const id of kept) link.run(entryId, id);
	}
}

/** Every tag actually in use, commonest first. */
export function listTags(): TagOption[] {
	return plainAll<TagOption>(
		db
			.prepare(
				`SELECT t.id, t.name, t.kind, COUNT(et.entry_id) AS count
				 FROM tags t
				 JOIN entry_tags et ON et.tag_id = t.id
				 GROUP BY t.id
				 HAVING count > 0
				 ORDER BY count DESC, t.name ASC`
			)
			.all()
	);
}

/** Just these tags (the filters that are on), for their names: the whole list is asked for when the Filter menu opens. */
export function tagsById(ids: number[]): TagOption[] {
	if (!ids.length) return [];
	return plainAll<TagOption>(
		db
			.prepare(
				`SELECT t.id, t.name, t.kind, COUNT(et.entry_id) AS count
				 FROM tags t LEFT JOIN entry_tags et ON et.tag_id = t.id
				 WHERE t.id IN (${ids.map(() => '?').join(', ')}) GROUP BY t.id`
			)
			.all(...ids)
	);
}

export const anyTags = (): boolean => Boolean(db.prepare('SELECT 1 FROM entry_tags LIMIT 1').get());

export function tagsForEntry(entryId: number): TagOption[] {
	return plainAll<TagOption>(
		db
			.prepare(
				`SELECT t.id, t.name, t.kind, 0 AS count
				 FROM tags t JOIN entry_tags et ON et.tag_id = t.id
				 WHERE et.entry_id = ? ORDER BY t.kind, t.name`
			)
			.all(entryId)
	);
}
