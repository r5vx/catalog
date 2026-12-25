const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const inside = (parent, child) => {
	const relative = path.relative(parent, child);
	return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
};

function destinationFor(parent, source, controlDir, installDir) {
	const target = path.join(fs.realpathSync(parent), 'Catalog');
	if ([source, controlDir, installDir].filter(Boolean).some((dir) => inside(dir, target) || inside(target, dir))) {
		throw new Error("Choose a folder outside Catalog's own folders.");
	}
	return target;
}

function readLocation(controlDir) {
	try {
		const location = JSON.parse(fs.readFileSync(path.join(controlDir, 'data-location.json'), 'utf8'));
		if (typeof location !== 'string' || !path.isAbsolute(location)) throw new Error('data-location.json names no folder');
		return location;
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
		return controlDir;
	}
}

function digest(file) {
	const fd = fs.openSync(file, 'r');
	try {
		const hash = createHash('sha256');
		const block = Buffer.allocUnsafe(1024 * 1024);
		let bytes;
		while ((bytes = fs.readSync(fd, block)) > 0) hash.update(block.subarray(0, bytes));
		return hash.digest('hex');
	} finally {
		fs.closeSync(fd);
	}
}

const SKIP_NAMES = new Set([
	'data-location.json',
	'data-move.json',
	'data-location.next',
	'SingletonLock',
	'SingletonCookie',
	'SingletonSocket',
	'LOCK',
	'lockfile',
	'library.db-wal',
	'library.db-shm',
	// Rebuildable Chromium caches that can stay locked briefly during relaunch.
	'Cache',
	'Code Cache',
	'GPUCache',
	'DawnGraphiteCache',
	'DawnWebGPUCache',
	'GrShaderCache',
	'GraphiteDawnCache',
	'ShaderCache',
	'Crashpad'
]);

function copyVerified(source, target) {
	for (const name of fs.readdirSync(source)) {
		if (SKIP_NAMES.has(name) || name.endsWith('.tmp') || name.endsWith('.lock') || name.endsWith('-wal') || name.endsWith('-shm')) continue;
		const from = path.join(source, name);
		const to = path.join(target, name);
		const stat = fs.lstatSync(from);
		if (stat.isDirectory()) {
			fs.mkdirSync(to);
			copyVerified(from, to);
		} else if (stat.isFile()) {
			fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
			if (digest(from) !== digest(to)) throw new Error("A file didn't copy correctly. Nothing was moved.");
		} else {
			throw new Error("Catalog's folder has a link or a file that can't be copied. Nothing was moved.");
		}
	}
}

/** What's in a library, to compare the copy with the original; `damaged` is said when it isn't whole. */
function libraryCounts(dbFile, damaged) {
	const db = new DatabaseSync(dbFile, { readOnly: true });
	try {
		if (db.prepare('PRAGMA quick_check').all().some((row) => row.quick_check !== 'ok')) throw new Error(damaged);
		const count = (table) => {
			try {
				return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0);
			} catch {
				return 0;
			}
		};
		return { entries: count('entries'), settings: count('settings'), categories: count('categories') };
	} finally {
		db.close();
	}
}

function checkpointDb(dbFile) {
	if (!fs.existsSync(dbFile)) return;
	const db = new DatabaseSync(dbFile);
	try {
		db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	} finally {
		db.close();
	}
}

function moveData(controlDir, source, parent, installDir) {
	const target = destinationFor(parent, fs.realpathSync(source), fs.realpathSync(controlDir), installDir);
	const sourceDb = path.join(source, 'library.db');
	if (!fs.existsSync(sourceDb)) {
		throw new Error("Your library isn't in its folder. Nothing was moved.");
	}
	// Flush SQLite WAL into library.db (and inventory.db if present) before copying so no recent writes are lost.
	checkpointDb(sourceDb);
	try { checkpointDb(path.join(source, 'inventory', 'inventory.db')); } catch {}
	const before = libraryCounts(sourceDb, 'Part of your library is damaged. Nothing was moved.');
	fs.mkdirSync(target);
	try {
		copyVerified(source, target);
		const wrongCopy = "The copy of your library isn't right. Nothing was moved.";
		const after = libraryCounts(path.join(target, 'library.db'), wrongCopy);
		if (after.entries !== before.entries || after.settings !== before.settings || after.categories !== before.categories) throw new Error(wrongCopy);
		const next = path.join(controlDir, 'data-location.next');
		fs.writeFileSync(next, JSON.stringify(target), { flush: true });
		fs.renameSync(next, path.join(controlDir, 'data-location.json'));
		return target;
	} catch (error) {
		try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
		throw error;
	}
}

const REASONS = {
	EEXIST: 'There is already a Catalog folder there. Choose another place.',
	ENOSPC: "There isn't enough room there. Nothing was moved.",
	EACCES: "Catalog isn't allowed to write there. Choose another place.",
	EPERM: "Catalog isn't allowed to write there. Choose another place."
};
/** What to say when it didn't work: Windows' own errors in words. */
const whyNotMoved = (error) => REASONS[error.code] ?? error.message;

module.exports = { destinationFor, moveData, readLocation, whyNotMoved };
