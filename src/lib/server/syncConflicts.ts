import { db } from './db/index';

const insert = db.prepare('INSERT INTO sync_conflicts (profile, at, title, field, local, remote, winner) VALUES (?, ?, ?, ?, ?, ?, ?)');
const prune = db.prepare('DELETE FROM sync_conflicts WHERE profile = ? AND id < (SELECT id FROM sync_conflicts WHERE profile = ? ORDER BY id DESC LIMIT 1 OFFSET 99)');
const history = db.prepare('SELECT at, title, field, local, remote, winner FROM sync_conflicts WHERE profile = ? ORDER BY id DESC LIMIT 100');

export const syncConflicts = (profile: number) => history.all(profile);

export function recordConflict(profile: number, title: string, field: string, local: string, remote: string, winner: 'local' | 'remote') {
	if (local === remote) return;
	insert.run(profile, Date.now(), title, field, local, remote, winner);
	prune.run(profile, profile);
}
