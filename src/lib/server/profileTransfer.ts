/**
 * Take one profile out of a shared family Catalog and into a Catalog of its own.
 *
 * The file holds everything that belongs to that profile: for the owner, the library and its tags/cast;
 * for a family profile, their own list; then their watch progress and hours, lists, saved games, manga
 * and language choices. Settings, notes pages, downloads and sign-ins stay with the library.
 *
 * On a new, empty Catalog it becomes the owner profile (the library itself). On a Catalog that already
 * has a library it is added as a new family profile. Either way everything is written in one transaction
 * and nothing here touches the Online account: a recovery code (Settings -> Online) carries that over.
 */
import { randomBytes } from 'node:crypto';
import { db } from './db';
import { BACKUP_TABLES } from './backupTables';
import { addProfile, getOrderCache, listProfiles, profileExists, saveOrderCache, updateProfile } from './db/queries';
import { PROFILE_COLORS } from '$lib/constants';
import { MAIN_PROFILE } from './profile';

type Row = Record<string, unknown>;

export type ProfileTransfer = {
	catalogProfile: 1;
	formatVersion: 1;
	exportedAt: string;
	profile: { name: string; color: string; owner: boolean };
	languagePrefs: Row | null;
	tables: Record<string, Row[]>;
};

export type ProfileTransferPreview = {
	mode: 'owner' | 'family';
	profile: string;
	titles: number;
	progress: number;
	lists: number;
	manga: number;
};

export type ProfileTransferResult = ProfileTransferPreview & { id: number; color: string };

export class ProfileTransferProblem extends Error {}

const SKIP = new Map(BACKUP_TABLES.map((one) => [one.table, one.skip ?? []]));
const SCOPED: { key: string; table: string }[] = [
	{ key: 'watchProgress', table: 'watch_progress' },
	{ key: 'watchDays', table: 'watch_days' },
	{ key: 'caughtUp', table: 'caught_up' },
	{ key: 'continueHidden', table: 'continue_hidden' },
	{ key: 'myLists', table: 'my_lists' },
	{ key: 'myListTitles', table: 'my_list_titles' },
	{ key: 'liveSaved', table: 'live_saved' },
	{ key: 'mangaProgress', table: 'manga_progress' },
	{ key: 'mangaProgressArt', table: 'manga_progress_art' },
	{ key: 'mangaAdded', table: 'manga_added' },
	{ key: 'mangaReadingOff', table: 'manga_reading_off' },
	{ key: 'localComments', table: 'local_comments' },
	{ key: 'localCommentVotes', table: 'local_comment_votes' }
];
const OWNER_TABLES: { key: string; table: string }[] = [
	{ key: 'categories', table: 'categories' },
	{ key: 'entries', table: 'entries' },
	{ key: 'tags', table: 'tags' },
	{ key: 'entryTags', table: 'entry_tags' },
	{ key: 'people', table: 'people' },
	{ key: 'entryCast', table: 'entry_cast' },
	{ key: 'watchOrders', table: 'my_watch_orders' }
];

const q = (word: string) => `"${word.replaceAll('"', '""')}"`;
const scalar = (value: unknown): string | number | null => {
	if (value === undefined || value === null) return null;
	if (typeof value === 'string' || typeof value === 'number') return value;
	throw new ProfileTransferProblem('Part of this profile file is damaged.');
};
const text = (value: unknown, most = 400): string => (typeof value === 'string' ? value.trim().slice(0, most) : '');
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
const int = (value: unknown): number | null => (num(value) === null ? null : Math.trunc(num(value)!));
const nowText = () => new Date().toISOString();

function columnsOf(table: string): { name: string; notnull: number; dflt_value: string | null }[] {
	try {
		return db.prepare(`PRAGMA table_info(${q(table)})`).all() as { name: string; notnull: number; dflt_value: string | null }[];
	} catch {
		return [];
	}
}

function rowsOf(table: string, columns: string[], where: string, params: (string | number)[]): Row[] {
	if (!columns.length) return [];
	try {
		return (db.prepare(`SELECT ${columns.map(q).join(', ')} FROM ${q(table)} WHERE ${where}`).all(...params) as Row[]).map((row) => ({ ...row }));
	} catch {
		return [];
	}
}

function tableRows(table: string, profile: number): Row[] {
	const columns = columnsOf(table)
		.map((column) => column.name)
		.filter((name) => !(SKIP.get(table) ?? []).includes(name));
	if (!columns.some((name) => name === 'profile')) return [];
	if (table === 'my_lists' && columns.includes('deleted_at')) {
		const rows = rowsOf(table, columns, 'profile = ? AND deleted_at IS NULL', [profile]);
		// (Keep only titles of lists that are still here.)
		return rows;
	}
	return rowsOf(table, columns, 'profile = ?', [profile]);
}

/** Everything one profile carries, as the file's plain object. */
export function exportProfile(profile: number): ProfileTransfer {
	if (!profileExists(profile)) throw new ProfileTransferProblem('No such profile');
	const meta = listProfiles().find((one) => one.id === profile) ?? { id: profile, name: 'Me', color: PROFILE_COLORS[0] };
	const owner = profile === MAIN_PROFILE;
	const tables: Record<string, Row[]> = {};
	for (const { key, table } of OWNER_TABLES) {
		if (!owner) continue;
		const columns = columnsOf(table).map((column) => column.name);
		if (!columns.length) continue;
		tables[key] = rowsOf(table, columns, '1 = 1', []);
	}
	const profileTitles = owner ? [] : tableRows('profile_titles', profile);
	if (!owner) tables.profileTitles = profileTitles;
	for (const { key, table } of SCOPED) {
		let rows = tableRows(table, profile);
		if (table === 'my_list_titles' && tables.myLists) {
			const lists = new Set(tables.myLists.map((one) => String(one.id ?? '')).filter(Boolean));
			rows = rows.filter((one) => lists.has(String(one.list ?? '')));
		}
		tables[key] = rows;
	}
	const prefs = getOrderCache(`language-prefs|${profile}`)?.value;
	return {
		catalogProfile: 1,
		formatVersion: 1,
		exportedAt: nowText(),
		profile: { name: meta.name, color: meta.color, owner },
		languagePrefs: prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? (prefs as Row) : null,
		tables
	};
}

/** Check a file before anything is written, the way readBackup does. */
export function readProfileTransfer(raw: string): ProfileTransfer {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
	} catch {
		throw new ProfileTransferProblem("This isn't a Catalog profile file, or part of it is missing.");
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ProfileTransferProblem("This isn't a Catalog profile file, or part of it is missing.");
	const file = parsed as Record<string, unknown>;
	if (file.catalogProfile !== 1) throw new ProfileTransferProblem("This isn't a Catalog profile file, or part of it is missing.");
	if (Number(file.formatVersion ?? 1) > 1) throw new ProfileTransferProblem('This profile file is from a newer Catalog. Update Catalog first.');
	const who = file.profile;
	if (!who || typeof who !== 'object' || Array.isArray(who)) throw new ProfileTransferProblem('Part of this profile file is damaged.');
	const profile = who as Record<string, unknown>;
	const name = text(profile.name, 100);
	if (!name) throw new ProfileTransferProblem('Part of this profile file is damaged.');
	const color = typeof profile.color === 'string' && PROFILE_COLORS.includes(profile.color as (typeof PROFILE_COLORS)[number]) ? (profile.color as string) : '';
	const owner = profile.owner === true;
	const tablesInput = file.tables;
	if (!tablesInput || typeof tablesInput !== 'object' || Array.isArray(tablesInput)) throw new ProfileTransferProblem("This isn't a Catalog profile file, or part of it is missing.");
	const tables: Record<string, Row[]> = {};
	for (const [key, value] of Object.entries(tablesInput as Record<string, unknown>)) {
		if (!Array.isArray(value)) throw new ProfileTransferProblem('Part of this profile file is damaged.');
		tables[key] = value.map((one) => {
			if (!one || typeof one !== 'object' || Array.isArray(one)) throw new ProfileTransferProblem('Part of this profile file is damaged.');
			const row: Row = {};
			for (const [col, val] of Object.entries(one as Record<string, unknown>)) row[col] = scalar(val);
			return row;
		});
	}
	if (owner && !Array.isArray(tables.entries)) throw new ProfileTransferProblem("This isn't a Catalog profile file, or part of it is missing.");
	if (!owner && !Array.isArray(tables.profileTitles)) throw new ProfileTransferProblem("This isn't a Catalog profile file, or part of it is missing.");
	const prefs = file.languagePrefs && typeof file.languagePrefs === 'object' && !Array.isArray(file.languagePrefs) ? (file.languagePrefs as Row) : null;
	return {
		catalogProfile: 1,
		formatVersion: 1,
		exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt : '',
		profile: { name, color, owner },
		languagePrefs: prefs,
		tables
	};
}

const countRows = (table: string): number => {
	try {
		return (db.prepare(`SELECT COUNT(*) AS n FROM ${q(table)}`).get() as { n: number }).n;
	} catch {
		return 0;
	}
};

/** A brand-new Catalog has nothing of its own yet: then the profile comes in as the owner profile. */
function targetMode(): 'owner' | 'family' {
	const empty = ['entries', 'profile_titles', 'notes', 'my_lists', 'manga_added', 'manga_progress', 'watch_progress', 'live_saved'].every((table) => countRows(table) === 0);
	return empty ? 'owner' : 'family';
}

export function previewProfileTransfer(file: ProfileTransfer): ProfileTransferPreview {
	const mode = targetMode();
	if (mode === 'family' && listProfiles().length >= 8) throw new ProfileTransferProblem('There can be 8 profiles at most.');
	const titles = file.profile.owner ? (file.tables.entries?.length ?? 0) : (file.tables.profileTitles?.length ?? 0);
	const lists = (file.tables.myLists ?? []).filter((row) => row.deleted_at === null || row.deleted_at === undefined).length;
	return {
		mode,
		profile: file.profile.name,
		titles,
		progress: (file.tables.watchProgress ?? []).length,
		lists,
		manga: new Set((file.tables.mangaProgress ?? []).map((row) => String(row.series ?? ''))).size
	};
}

const CATEGORY_NAMES: Record<string, string> = { movies: 'Movies', tv: 'TV Shows', anime: 'Anime', manga: 'Manga & Webtoons' };

export function importProfileTransfer(file: ProfileTransfer): ProfileTransferResult {
	const plan = previewProfileTransfer(file);
	const owner = plan.mode === 'owner';
	const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
	let target = MAIN_PROFILE;
	let color = '';
	let insertedTitles = 0;
	db.exec('BEGIN IMMEDIATE');
	try {
		for (const one of triggers) db.exec(`DROP TRIGGER ${q(one.name)}`);
		if (owner) {
			target = MAIN_PROFILE;
			color = file.profile.color || PROFILE_COLORS[0];
			updateProfile(MAIN_PROFILE, file.profile.name, color);
		} else {
			target = addProfile(file.profile.name.slice(0, 20) || 'Profile');
			color = file.profile.color || PROFILE_COLORS[target % PROFILE_COLORS.length] || PROFILE_COLORS[0];
			db.prepare('UPDATE profiles SET color = ? WHERE id = ?').run(color, target);
		}

		const columns = (table: string) => columnsOf(table).map((column) => column.name);
		const insert = (table: string, values: Record<string, unknown>, mode: 'insert' | 'ignore' = 'insert') => {
			const known = new Set(columns(table));
			const keys = Object.keys(values).filter((key) => known.has(key));
			if (!keys.length) return null;
			const statement = db.prepare(`INSERT ${mode === 'ignore' ? 'OR IGNORE ' : ''}INTO ${q(table)} (${keys.map(q).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`);
			return Number(statement.run(...keys.map((key) => scalar(values[key]))).lastInsertRowid);
		};

		// Categories (for an owner's library): by slug, so the target's own ids are used.
		const collectedCategories = new Map<string, number>();
		const categories = new Map<number, { slug: string; name: string; emoji: string; sort: number }>();
		for (const row of file.tables.categories ?? []) {
			const slug = text(row.slug, 80);
			if (!slug) continue;
			const id = int(row.id);
			const name = text(row.name, 120) || CATEGORY_NAMES[slug] || slug;
			const emoji = text(row.emoji, 20) || '🎬';
			const sort = int(row.sort_order) ?? 0;
			if (id !== null) categories.set(id, { slug, name, emoji, sort });
			if (collectedCategories.has(slug)) continue;
			let targetId = (db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug) as { id: number } | undefined)?.id;
			if (!targetId) targetId = insert('categories', { name, slug, emoji, sort_order: sort }) ?? 0;
			collectedCategories.set(slug, targetId);
		}
		const categoryFor = (slug: string): number => {
			const clean = slug.trim().slice(0, 80) || 'movies';
			const found = collectedCategories.get(clean) ?? (db.prepare('SELECT id FROM categories WHERE slug = ?').get(clean) as { id: number } | undefined)?.id;
			if (found) return found;
			const made = insert('categories', { name: CATEGORY_NAMES[clean] || clean.replace(/\b\w/g, (l) => l.toUpperCase()), slug: clean, emoji: '🎬', sort_order: 0 }) ?? 0;
			collectedCategories.set(clean, made);
			return made;
		};
		const categorySlugOfOld = (id: number | null) => (id !== null && categories.get(id)?.slug) || 'movies';

		if (owner) {
			// The library itself: entries (or a family profile's list promoted to the owner's library).
			const entries = file.profile.owner ? (file.tables.entries ?? []) : [];
			const entryMap = new Map<number, number>();
			const entriesColumns = columns('entries');
			for (let i = 0; i < entries.length; i++) {
				const row = entries[i];
				const title = text(row.title, 300);
				if (!title) continue;
				const values: Record<string, unknown> = { ...row, title };
				delete values.id;
				values.category_id = categoryFor(categorySlugOfOld(int(row.category_id))) || categoryFor('movies');
				values.created_at = text(row.created_at, 40) || nowText();
				values.updated_at = text(row.updated_at, 40) || values.created_at;
				const newId = insert('entries', Object.fromEntries(Object.entries(values).filter(([key]) => entriesColumns.includes(key))));
				if (newId) {
					insertedTitles++;
					const oldId = int(row.id);
					if (oldId !== null) entryMap.set(oldId, newId);
				}
			}
			// A family profile's own list, now as the library's entries (ratings and notes didn't exist there).
			for (const [i, row] of (file.profile.owner ? [] : file.tables.profileTitles ?? []).entries()) {
				const title = text(row.title, 300);
				if (!title) continue;
				const source = text(row.source, 40) || 'manual';
				const sourceId = text(row.source_id, 120) || `${source}-${int(row.id) ?? i + 1}`;
				const stamp = text(row.updated_at, 40) || nowText();
				const newId = insert('entries', {
					category_id: categoryFor(text(row.category, 40) || 'movies'),
					title,
					year: int(row.year),
					status: text(row.status, 30) || 'planned',
					poster_url: text(row.poster_url, 1000) || null,
					overview: text(row.overview, 4000) || null,
					source,
					source_id: sourceId,
					last_season: int(row.last_season),
					last_episode: int(row.last_episode),
					created_at: stamp,
					updated_at: stamp
				});
				if (newId) insertedTitles++;
			}
			if (file.profile.owner) {
				// Tags, cast and watch orders of an owner's library.
				const tagMap = new Map<number, number>();
				for (const row of file.tables.tags ?? []) {
					const name = text(row.name, 120);
					if (!name) continue;
					let id = (db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: number } | undefined)?.id;
					if (!id) id = insert('tags', { name, kind: text(row.kind, 30) || 'other' }) ?? 0;
					const old = int(row.id);
					if (old !== null && id) tagMap.set(old, id);
				}
				for (const row of file.tables.entryTags ?? []) {
					const entry = entryMap.get(int(row.entry_id) ?? -1);
					const tag = tagMap.get(int(row.tag_id) ?? -1);
					if (entry && tag) insert('entry_tags', { entry_id: entry, tag_id: tag }, 'ignore');
				}
				const peopleMap = new Map<number, number>();
				for (const row of file.tables.people ?? []) {
					const sourceId = text(row.source_id, 120);
					if (!sourceId) continue;
					let id = (db.prepare('SELECT id FROM people WHERE source_id = ?').get(sourceId) as { id: number } | undefined)?.id;
					if (!id) id = insert('people', { source_id: sourceId, name: text(row.name, 200) || sourceId, photo: text(row.photo, 1000) || null }) ?? 0;
					const old = int(row.id);
					if (old !== null && id) peopleMap.set(old, id);
				}
				for (const row of file.tables.entryCast ?? []) {
					const entry = entryMap.get(int(row.entry_id) ?? -1);
					const person = peopleMap.get(int(row.person_id) ?? -1);
					if (entry && person) insert('entry_cast', { entry_id: entry, person_id: person, character: text(row.character, 300) || null, ord: int(row.ord) ?? 0 }, 'ignore');
				}
				for (const row of file.tables.watchOrders ?? []) {
					const id = text(row.id, 100);
					if (id) insert('my_watch_orders', { id, name: text(row.name, 200) || id, added_at: text(row.added_at, 40) || nowText() }, 'ignore');
				}
			}
		} else {
			// A library that already has something: a new family profile with its own list.
			const rows: Record<string, unknown>[] = [];
			if (file.profile.owner) {
				const cats = new Map<number, string>();
				for (const row of file.tables.categories ?? []) {
					const id = int(row.id);
					const slug = text(row.slug, 80);
					if (id !== null && slug) cats.set(id, slug);
				}
				for (const [i, row] of (file.tables.entries ?? []).entries()) {
					const source = text(row.source, 40) || 'manual';
					const sourceId = text(row.source_id, 120) || `${source}-${int(row.id) ?? i + 1}`;
					rows.push({
						source, source_id: sourceId, title: text(row.title, 300), year: int(row.year),
						category: cats.get(int(row.category_id) ?? -1) || 'movies',
						poster_url: text(row.poster_url, 1000) || null, overview: text(row.overview, 4000) || null,
						status: text(row.status, 30) || 'planned', last_season: int(row.last_season), last_episode: int(row.last_episode),
						updated_at: text(row.updated_at, 40) || nowText()
					});
				}
			} else {
				rows.push(...(file.tables.profileTitles ?? []));
			}
			for (let i = 0; i < rows.length; i++) {
				const row = rows[i];
				const title = text(row.title, 300);
				if (!title) continue;
				const source = text(row.source, 40) || 'manual';
				const sourceId = text(row.source_id, 120) || `${source}-${int(row.id) ?? i + 1}`;
				const stamp = text(row.updated_at, 40) || nowText();
				const made = insert('profile_titles', {
					profile: target,
					source,
					source_id: sourceId,
					title,
					year: int(row.year),
					category: text(row.category, 40) || 'movies',
					poster_url: text(row.poster_url, 1000) || null,
					overview: text(row.overview, 4000) || null,
					status: text(row.status, 30) || 'planned',
					last_season: int(row.last_season),
					last_episode: int(row.last_episode),
					updated_at: stamp
				}, 'ignore');
				if (made) insertedTitles++;
			}
		}

		// Their own lists: ids that clash with a list already here get a new id.
		const listMap = new Map<string, string>();
		for (const row of file.tables.myLists ?? []) {
			if (row.deleted_at !== null && row.deleted_at !== undefined) continue;
			const oldId = text(row.id, 40);
			if (!oldId) continue;
			let newId = oldId;
			if (db.prepare('SELECT 1 FROM my_lists WHERE id = ?').get(newId)) newId = randomBytes(6).toString('hex');
			listMap.set(oldId, newId);
			insert('my_lists', {
				id: newId, profile: target, name: text(row.name, 200) || 'List', about: text(row.about, 1000) || '',
				ranked: int(row.ranked) ?? 0, shared: 0, created_at: int(row.created_at) ?? Date.now(),
				updated_at: int(row.updated_at) ?? Date.now(), deleted_at: null
			});
		}
		for (const row of file.tables.myListTitles ?? []) {
			const list = listMap.get(text(row.list, 40));
			if (!list) continue;
			insert('my_list_titles', {
				list, profile: target, key: text(row.key, 120), title: text(row.title, 300), year: text(row.year, 10) || '',
				type: text(row.type, 20) || 'movie', poster: text(row.poster, 1000) || '', place: int(row.place) ?? 0, added_at: int(row.added_at) ?? Date.now()
			}, 'ignore');
		}

		// Comments and votes kept on this computer (rare), remapping their numeric ids.
		const commentMap = new Map<number, number>();
		for (const row of file.tables.localComments ?? []) {
			const oldId = int(row.id);
			const parent = row.parent_id === null || row.parent_id === undefined ? null : commentMap.get(int(row.parent_id) ?? -1) ?? null;
			const made = insert('local_comments', {
				parent_id: parent, profile: target, tkey: text(row.tkey, 180), name: text(row.name, 120) || 'Someone',
				body: text(row.body, 20000), rating: num(row.rating), spoiler: int(row.spoiler) ?? 0,
				at: int(row.at) ?? Date.now(), deleted: int(row.deleted) ?? 0
			});
			if (made && oldId !== null) commentMap.set(oldId, made);
		}
		for (const row of file.tables.localCommentVotes ?? []) {
			const comment = commentMap.get(int(row.comment_id) ?? -1);
			if (comment) insert('local_comment_votes', { comment_id: comment, profile: target }, 'ignore');
		}

		// Progress, hours, caught-up, saved channels/games, manga: all have their own `profile` column.
		const skipComments = new Set(['local_comments', 'local_comment_votes']);
		for (const { key, table } of SCOPED) {
			if (skipComments.has(table)) continue;
			const known = columns(table);
			if (!known.includes('profile')) continue;
			const skip = new Set(SKIP.get(table) ?? []);
			const rows = key === 'myLists' || key === 'myListTitles' ? [] : (file.tables[key] ?? []);
			for (const row of rows) {
				const values: Record<string, unknown> = {};
				for (const column of known) {
					if (skip.has(column)) continue;
					values[column] = column === 'profile' ? target : row[column];
				}
				insert(table, values, 'ignore');
			}
		}

		if (file.languagePrefs && Object.keys(file.languagePrefs).length) {
			saveOrderCache(`language-prefs|${target}`, file.languagePrefs, Date.now());
		}
		for (const one of triggers) db.exec(one.sql);
		if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('A row points at one that is not there.');
		db.exec('COMMIT');
	} catch (error) {
		try {
			db.exec('ROLLBACK');
		} catch {}
		if (error instanceof ProfileTransferProblem) throw error;
		console.warn('[profile-transfer] import failed:', error instanceof Error ? error.message : error);
		throw new ProfileTransferProblem("Couldn't bring in that profile. Nothing was changed.");
	}
	return { ...plan, id: target, color };
}

/** A safe filename for the profile's file. */
export function profileTransferName(name: string): string {
	const who = name.trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'profile';
	return `${who}-catalog-profile-${new Date().toISOString().slice(0, 10)}.json`;
}
