// Makes a library copy safe to test with: no online sign-in, owner key, inventory or owner session,
// and points it at the local test meeting point. Usage: node prep.mjs <library.db> <onlineUrl>
import { DatabaseSync } from 'node:sqlite';
const [file, url] = process.argv.slice(2);
const db = new DatabaseSync(file);
const drop = ['onlineHouse', 'onlineKey', 'onlineAdminKey', 'onlineLibraryState', 'onlineSyncState', 'onlineReportsReviewed', 'inventoryOn', 'inventoryScope', 'ownerSessionHash', 'mainErrorsReported', 'discordPresenceByProfile'];
for (const key of drop) db.prepare('DELETE FROM settings WHERE key = ?').run(key);
db.prepare("INSERT INTO settings (key, value) VALUES ('onlineUrl', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(url);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
console.log('left:', db.prepare("SELECT key FROM settings WHERE key LIKE 'online%' OR key LIKE 'inventory%' OR key LIKE 'owner%'").all().map((r) => r.key).join(', '));
