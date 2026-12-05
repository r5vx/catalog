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
		throw new Error('Choose a folder outside Catalog’s install and data folders.');
	}
	return target;
}

function readLocation(controlDir) {
	try {
		const location = JSON.parse(fs.readFileSync(path.join(controlDir, 'data-location.json'), 'utf8'));
		if (typeof location !== 'string' || !path.isAbsolute(location)) throw new Error('Invalid Catalog data location.');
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

function copyVerified(source, target) {
	for (const name of fs.readdirSync(source)) {
		if (['data-location.json', 'data-move.json', 'data-location.next', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'].includes(name)) continue;
		const from = path.join(source, name);
		const to = path.join(target, name);
		const stat = fs.lstatSync(from);
		if (stat.isDirectory()) {
			fs.mkdirSync(to);
			copyVerified(from, to);
		} else if (stat.isFile()) {
			fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
			if (digest(from) !== digest(to)) throw new Error('A file did not copy correctly.');
		} else {
			throw new Error('Catalog data contains a link or unsupported file.');
		}
	}
}

function moveData(controlDir, source, parent, installDir) {
	const target = destinationFor(parent, fs.realpathSync(source), fs.realpathSync(controlDir), installDir);
	fs.mkdirSync(target);
	try {
		copyVerified(source, target);
		const db = new DatabaseSync(path.join(target, 'library.db'), { readOnly: true });
		try {
			if (db.prepare('PRAGMA quick_check').all().some((row) => row.quick_check !== 'ok')) throw new Error('The copied library did not pass verification.');
		} finally {
			db.close();
		}
		const next = path.join(controlDir, 'data-location.next');
		fs.writeFileSync(next, JSON.stringify(target), { flush: true });
		fs.renameSync(next, path.join(controlDir, 'data-location.json'));
		return target;
	} catch (error) {
		try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
		throw error;
	}
}

module.exports = { destinationFor, moveData, readLocation };
