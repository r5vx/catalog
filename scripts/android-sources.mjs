/**
 * A hash of every source file that goes into the Fire TV app (manifest, Java, assets, resources,
 * signing key). `build-tv.mjs` writes it beside the APK it builds, and `release.mjs` refuses to
 * ship an APK whose hash no longer matches the sources: a stale TV app is never released, even
 * after a fresh checkout where file timestamps say nothing.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const ANDROID_BUILD_FILE = 'catalog-tv.build.json';
const TEXT = /\.(?:java|xml|html?|css|js|json|txt|svg)$/i;

/** SHA-256 of a file (the built APK is small), for binding the marker to the exact APK. */
export function fileSha256(path) {
	return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function androidSourceHash(root, android = join(root, 'android')) {
	const files = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			const rel = relative(android, path).split(sep).join('/');
			if (entry.isDirectory()) {
				if (/^(?:src|assets|res)(?:\/|$)/.test(rel)) walk(path);
			} else if (
				rel === 'AndroidManifest.xml' ||
				rel === 'catalog-tv.keystore' ||
				/^(?:src|assets|res)\//.test(rel)
			) {
				files.push(path);
			}
		}
	};
	walk(android);
	const posix = (file) => relative(android, file).split(sep).join('/');
	files.sort((a, b) => (posix(a) < posix(b) ? -1 : posix(a) > posix(b) ? 1 : 0));
	const hash = createHash('sha256');
	for (const file of files) {
		hash.update(posix(file));
		hash.update('\0');
		const bytes = readFileSync(file);
		// Text line endings depend on the checkout (core.autocrlf); hash them normalized.
		const value = TEXT.test(file) ? Buffer.from(bytes.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8') : bytes;
		hash.update(value);
		hash.update('\0');
	}
	return hash.digest('hex');
}
