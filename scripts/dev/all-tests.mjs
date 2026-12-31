/**
 * Every test that runs by itself, several at once:
 *
 *   npm test                                          the quick ones (half a minute, nothing needed)
 *   npm test -- <a library copy> <scratch folder>     the ones in a hidden browser and a hidden desktop app too (a few
 *                                                     minutes), after `npm run build` with CATALOG_DB on a throwaway library
 *
 * A word at the end runs only the tests with it in their name: `npm test -- roku`. Nothing goes out but TMDB's
 * small answers, and nothing shows on the screen. What each one said is in <scratch folder>/<test>/said.log.
 *
 * Not in here: line-room-test (7 minutes), showbox-busy-test (4, makes its own videos), a11y-check (every page in every
 * size), quality-promotion-test (needs two videos), youtube-startup-test, youtube-ads-test and twitch-recording-test (the
 * real sites), and online/, which needs two Catalogs and a local friends server.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { availableParallelism, constants, setPriority, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const QUICK = [
	'archive-match-test.mjs', 'audit-fixes-test.mjs', 'caption-timing/alignment-test.mjs', 'copy-picking-test.mjs', 'credit-roll-test.mjs', 'data-location-test.cjs', 'direct-media-test.mjs', 'discord-presence-test.cjs', 'downloads-test.mjs',
	'episode-order-test.mjs', 'firetv-adb-test.mjs', 'game-search-test.mjs', 'hls-start-level-test.mjs', 'i18n-missing.mjs', 'inventory-test.mjs', 'known-slips-test.mjs', 'library-backup-test.mjs', 'live-test.mjs', 'mac-windows-test.mjs', 'manga-test.mjs', 'multilang-test.mjs',
	'online/owner-settings-test.mjs', 'relay-client-test.mjs', 'release-playback-test.mjs', 'replay-feed-test.mjs',
	'report-context-test.mjs', 'roku-check.mjs', 'source-fixes-test.mjs', 'source-transforms-test.mjs', 'stream-info-test.mjs', 'subtitle-episode-test.mjs', 'subtitle-files-test.mjs', 'subtitle-timing-test.mjs', 'tailscale-test.mjs', 'title-downloads-test.mjs', 'title-finder-test.mjs', 'torrent-sources-test.mjs', 'translate-test.mjs', 'ts-sound-test.mjs', 'audio-types-test.mjs', 'web-reviews-test.mjs', 'where-next-test.mjs',
	'whats-new-card-test.mjs', 'youtube-captions-test.mjs', 'youtube-copy-test.mjs', 'youtube-wall-test.mjs'
];
/** Longest first, so the last ones to finish are short. */
const BUILT = [
	'server-stops-test.mjs', 'relay-native-test.mjs', 'features-test.mjs', 'closing-test.mjs', 'menus-test.mjs', 'copy-choice-test.mjs', 'captions-setting-test.mjs', 'captions-from-audio-test.mjs', 'look-test.mjs', 'title-page-test.mjs', 'wrapped-test.mjs', 'player-places-test.mjs',
	'manga-reader-test.mjs', 'recent-pictures-test.mjs', 'watch-overtakes-test.mjs', 'slow-showbox-test.mjs', 'stuck-video-test.mjs', 'hiding-test.mjs', 'told-problems-test.mjs', 'phone-ui-test.mjs',
	'rooms-test.mjs', 'comments-test.mjs', 'profile-test.mjs', 'friend-requests-test.mjs', 'profile-transfer-test.mjs', 'browse-test.mjs', 'live-page-test.mjs', 'tv-test.mjs', 'home-test.mjs', 'hianime-film-test.mjs', 'part-copy-test.mjs', 'phone-taps-test.mjs', 'notes-editor-test.mjs', 'seen-all-test.mjs', 'restore-test.mjs', 'doors-test.mjs', 'episode-marks-test.mjs'
];

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const library = args[0] && existsSync(args[0]) && statSync(args[0]).isFile() ? resolve(args.shift()) : null;
if (library && /AppData[\\/]Roaming[\\/]Catalog/i.test(library)) throw new Error('A library copy, please, never the real one');
if (library && !args[0]) throw new Error('A scratch folder after the library copy, please');
const work = library ? resolve(args.shift()) : mkdtempSync(join(tmpdir(), 'catalog-tests-'));
const word = args[0] ?? '';
mkdirSync(work, { recursive: true });
try {
	setPriority(constants.priority.PRIORITY_BELOW_NORMAL); // (The owner may be using the PC. What it starts takes this over.)
} catch {}

/** Each one is a hidden browser and a Catalog of its own: up to six at once, fewer on a small processor (CATALOG_TEST_AT_ONCE overrides the cap for a busy computer). */
const AT_ONCE = Math.max(2, Math.min(Number(process.env.CATALOG_TEST_AT_ONCE) || 6, Math.floor(availableParallelism() / 2.5)));

let number = 0;
/** One test, with its own folder, ports and throwaway library. */
function run(file, more = []) {
	const name = file.replace(/^.*\//, '').replace(/\.[cm]js$/, '');
	const folder = join(work, name);
	mkdirSync(folder, { recursive: true });
	const said = createWriteStream(join(folder, 'said.log'));
	const at = number++;
	const began = Date.now();
	const child = spawn(process.execPath, [...(file.startsWith('roku') ? ['--test'] : []), join(here, file), ...more], {
		cwd: join(here, '..', '..'),
		windowsHide: true,
		env: {
			...process.env,
			CATALOG_DB: join(folder, 'nothing.db'),
			// (5600 on reached 6000, which no browser opens; 7680 is Windows Update's own.)
			CATALOG_TEST_PORT: String(7100 + at * 10 + (at >= 57 ? 20 : 0)),
			CATALOG_TEST_EDGE_PORT: String(9600 + at),
			CATALOG_TEST_MEETING_PORT: String(8900 + at),
			CATALOG_TEST_PICTURES: join(work, 'pictures'),
			CATALOG_CUT_OFF: '' // (For the servers they start, which set it themselves. The tests fetch the pictures.)
		}
	});
	child.stdout.pipe(said, { end: false });
	child.stderr.pipe(said, { end: false });
	return new Promise((done) => {
		const limit = setTimeout(() => {
			said.write('\nStopped: it took longer than five minutes.\n');
			try {
				execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
			} catch {}
		}, 300_000);
		child.on('close', (code) => {
			clearTimeout(limit);
			said.end(() => {
				console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name.padEnd(26)} ${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s`);
				if (code !== 0) console.log(readFileSync(join(folder, 'said.log'), 'utf8').trimEnd().split('\n').slice(-25).map((line) => `       ${line.slice(0, 220)}`).join('\n'));
				done(code === 0);
			});
		});
	});
}

/** Runs them `most` at a time; how many failed. */
async function all(files, most, more) {
	const left = files.filter((file) => file.includes(word));
	let failed = 0;
	await Promise.all(Array.from({ length: most }, async () => {
		while (left.length) {
			const file = left.shift();
			if (!(await run(file, more(file)))) failed++;
		}
	}));
	return failed;
}

const began = Date.now();
let failed = await all(QUICK, AT_ONCE, (file) => (file.startsWith('data-location') ? [join(work, 'data-location-test')] : []));
if (library) {
	failed += await all(BUILT, AT_ONCE, (file) => [library, join(work, file.replace('.mjs', ''))]);
}
console.log(`${failed ? `${failed} failed` : 'All passed'}, ${number} tests in ${Math.round((Date.now() - began) / 1000)} s${failed || library ? `. What each one said: ${work}` : ''}`);
if (!failed && !library) rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);

