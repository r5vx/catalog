/**
 * Ships a new version to your friends.
 *
 * What it does, in order:
 *   1. bumps the version number in package.json
 *   2. builds the web app, then the desktop app, into `dist-release`
 *   3. puts the icon on it and wraps it in an installer
 *   4. commits, tags, and pushes
 *   5. uploads the installer to GitHub Releases
 *
 * It builds into its own folder rather than `dist-app`, so **you don't have to
 * close Catalog to make a release**. The copy you use day to day is untouched.
 *
 * The installer is always built with `--publish never` and uploaded separately,
 * for one reason: electron-builder's own publisher writes `latest.yml` only as
 * it uploads, so a failed upload leaves you with an installer and no way to
 * publish it by hand. Built this way, both files are always on disk.
 *
 * Uploading needs a GitHub token in `.env` as GH_TOKEN. Without one everything
 * is still built and the script tells you which two files to upload.
 *
 *   npm run release              1.0.0 -> 1.0.1
 *   npm run release -- minor     1.0.0 -> 1.1.0
 *   npm run release -- major     1.0.0 -> 2.0.0
 *   npm run release -- 1.4.2     exactly that
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { releaseDownloads } from './release-downloads.mjs';
import { lowTrust } from './folder-trust.mjs';
import { ANDROID_BUILD_FILE, androidSourceHash, fileSha256 } from './android-sources.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packageFile = join(root, 'package.json');

/** Kept apart from dist-app so a running Catalog.exe never blocks a release. */
const OUT = 'dist-release';
const UNPACKED = `${OUT}/win-unpacked`;

/** npm and npx are .cmd files on Windows, so they need a shell to start. */
const run = (command, args) =>
	spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: true });

/**
 * git, without a shell.
 *
 * With `shell: true` the arguments are concatenated rather than quoted, so
 * `commit -m Release 1.0.1` reached git as three words and it read the version
 * as a file path — the commit failed while the release carried on regardless.
 */
const git = (...args) => spawnSync('git', args, { cwd: root, stdio: 'inherit' });

const stop = (message) => {
	console.error(`\n${message}\n`);
	process.exit(1);
};

/* ------------------------------------------------------------- the version */

const manifest = JSON.parse(readFileSync(packageFile, 'utf8'));
const [major, minor, patch] = manifest.version.split('.').map(Number);
const previous = manifest.version;

const asked = process.argv[2] ?? 'patch';

const next =
	asked === 'major'
		? `${major + 1}.0.0`
		: asked === 'minor'
			? `${major}.${minor + 1}.0`
			: asked === 'patch'
				? `${major}.${minor}.${patch + 1}`
				: asked;

if (!/^\d+\.\d+\.\d+$/.test(next)) {
	stop(`"${asked}" isn't a version. Use major, minor, patch, or something like 1.4.2.`);
}

const writeVersion = (value) => {
	manifest.version = value;
	writeFileSync(packageFile, JSON.stringify(manifest, null, '\t') + '\n', 'utf8');
};

const problem = lowTrust(root);
if (problem) stop(problem);

// The Fire TV app served at /catalog-tv.apk and pushed to TVs must match the Android sources
// and the version Catalog offers (src/lib/tvInstall.ts). It isn't built by this script.
const fireTvApk = join(root, 'static', 'catalog-tv.apk');
const androidManifest = readFileSync(join(root, 'android', 'AndroidManifest.xml'), 'utf8');
const manifestCode = Number(/android:versionCode="(\d+)"/.exec(androidManifest)?.[1] ?? 0);
const installCode = Number(/TV_APP_VERSION\s*=\s*(\d+)/.exec(readFileSync(join(root, 'src', 'lib', 'tvInstall.ts'), 'utf8'))?.[1] ?? 0);
let androidBuild = null;
try {
	androidBuild = JSON.parse(readFileSync(join(root, 'android', ANDROID_BUILD_FILE), 'utf8'));
} catch {}
const androidSources = androidSourceHash(root);
if (
	!manifestCode ||
	!existsSync(fireTvApk) ||
	manifestCode !== installCode ||
	androidBuild?.versionCode !== manifestCode ||
	androidBuild?.source !== androidSources ||
	androidBuild?.apkSha256 !== fileSha256(fireTvApk)
) {
	stop(
		'The Fire TV app (static/catalog-tv.apk) is missing, stale against android/ sources, or its\n' +
		`versionCode (${manifestCode}) doesn't match TV_APP_VERSION (${installCode}).\n` +
		'  Or the marker does not match the APK file on disk (apkSha256).\n' +
		'  Bump android/AndroidManifest.xml versionCode/versionName and src/lib/tvInstall.ts TV_APP_VERSION,\n' +
		'  then run "npm run tv" (needs Android SDK platform 34 + build-tools + a JDK) before releasing.'
	);
}

console.log(`\n- Releasing ${previous} -> ${next} -\n`);
writeVersion(next);

/* ----------------------------------------------------------------- the notes */

/**
 * The notes are stamped **before** anything is built, and that order matters.
 *
 * `RELEASE_NOTES.md` is packaged into the app, and the Updates page reads the
 * copy inside it. Stamping afterwards meant every release shipped a file that
 * still had its own changes sitting under "## Unreleased" — so the app listed
 * the version it was running as unreleased, which is exactly backwards.
 */
const notesFile = join(root, 'RELEASE_NOTES.md');
const notesBefore = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : null;

/** Put the version and the notes back, so a failed build leaves nothing half-done. */
const abort = (message) => {
	writeVersion(previous);
	if (notesBefore !== null) writeFileSync(notesFile, notesBefore, 'utf8');
	stop(message);
};

/**
 * Takes the bullets from under "## Unreleased", and stamps that heading with
 * the version being shipped.
 *
 * The app shows these on its Updates page, so they're written for whoever is
 * using it rather than whoever wrote it. An empty section is a mistake worth
 * stopping for — a release nobody can read the changes of is half a release.
 */
function takeNotes() {
	if (!existsSync(notesFile)) return { title: '', body: '', reused: false };

	const text = readFileSync(notesFile, 'utf8');
	// The heading carries the update's title: "## Unreleased — Skip Intro and faster loading".
	const match = /^## Unreleased(?:[ \t]*[—–-][ \t]*(.+?))?[ \t]*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);

	const title = (match?.[1] ?? '').trim();
	const body = (match?.[2] ?? '').trim();
	if (title && body) {
		// (This computer's day: the world's clock is already on tomorrow in the evening here.)
		const today = new Date().toLocaleDateString('sv-SE');

		writeFileSync(
			notesFile,
			text.replace(/^## Unreleased.*$/m, `## Unreleased

## ${next} — ${today} — ${title}`),
			'utf8'
		);

		return { title, body, reused: false };
	}
	// Run again for the same version (the last run stamped the notes, then its build or upload
	// failed): use the section already stamped for it and leave the file as it is.
	if (next === previous) {
		const escaped = next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const stamped = new RegExp(`^## ${escaped} [—–-] \\d{4}-\\d{2}-\\d{2} [—–-] (.+?)[ \\t]*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text);
		const againTitle = (stamped?.[1] ?? '').trim();
		const againBody = (stamped?.[2] ?? '').trim();
		if (againTitle && againBody) return { title: againTitle, body: againBody, reused: true };
	}
	return { title, body: '', reused: false };
}

const { title: releaseTitle, body: notes, reused: notesReused } = takeNotes();

if (!releaseTitle) {
	abort(
		'The "## Unreleased" heading in RELEASE_NOTES.md has no title.\n' +
			'  Name the update on that line, like:  ## Unreleased - Skip Intro and faster loading'
	);
}

if (!notes) {
	abort(
		'There is nothing under "## Unreleased" in RELEASE_NOTES.md.\n' +
			'  Write a couple of bullets about what changed, then run this again.'
	);
}

if (notesReused) console.log(`\n(Retrying ${next}: using the notes already stamped for it.)`);

console.log('What this release says:\n');
console.log(notes.replace(/^/gm, '  '));

/* -------------------------------------------------------------- the build */

/**
 * Clear out the last release's files first.
 *
 * They are named per version, so they don't overwrite each other — and an
 * older installer sitting in the folder was picked up and published under the
 * new version's tag, with a latest.yml pointing at a file that wasn't there.
 */
// (The whole folder, not only last time's installer: a stale win-unpacked or Catalog.exe from an
// earlier attempt could make a failed build look successful.)
if (existsSync(join(root, OUT))) {
	try {
		rmSync(join(root, OUT), { recursive: true, force: true });
	} catch (error) {
		abort(`Could not clear the old ${OUT} folder: ${error.message}`);
	}
}

// The web build loads the server code, which opens the library and adds any new columns.
// Give it a throwaway library so building never touches the real one.
process.env.CATALOG_DB = join(tmpdir(), 'catalog-build', 'library.db');

console.log('— Building the web app —');
if (run('npm', ['run', 'build']).status !== 0) {
	abort('The web build failed, so the version was put back. Nothing was released.');
}

console.log('\n- Packaging the desktop app -');
const packagingStarted = Date.now();
run('npx', ['electron-builder', '--win', 'dir', '--x64', `-c.directories.output=${OUT}`]);

const exeFile = join(root, UNPACKED, 'Catalog.exe');
if (!existsSync(exeFile) || statSync(exeFile).mtimeMs < packagingStarted - 2000) {
	abort('No fresh app was produced. See the errors above.');
}

// Before the installer, not after: an installer made from an un-iconed folder
// installs an un-iconed app, and electron-builder's own icon step doesn't run
// on this machine.
console.log('\n— Setting the app icon —');
if (run('node', ['scripts/set-exe-icon.mjs', UNPACKED]).status !== 0) {
	abort('Could not set the icon.');
}

/**
 * Write the file that tells an installed Catalog where to look for updates.
 *
 * electron-builder normally injects this while packaging, but we package with
 * `--win dir` and then wrap with `--prepackaged`, which skips that phase — so
 * it never appeared, and every installed copy failed its update check with
 * "ENOENT: app-update.yml". Writing it here keeps the icon fix, which needs
 * --prepackaged, without losing the updater.
 */
const publish = manifest.build.publish[0];

writeFileSync(
	join(root, UNPACKED, 'resources', 'app-update.yml'),
	[
		`provider: ${publish.provider}`,
		`owner: ${publish.owner}`,
		`repo: ${publish.repo}`,
		`updaterCacheDirName: ${manifest.name}-updater`,
		''
	].join('\n'),
	'utf8'
);

console.log('\n— Building the installer —');
run('npx', [
	'electron-builder',
	'--win',
	'nsis',
	'--x64',
	'--prepackaged',
	UNPACKED,
	`-c.directories.output=${OUT}`,
	'--publish',
	'never'
]);

const outDir = join(root, OUT);

// By exact name, not "the first exe in the folder".
const installerName = `Catalog-Setup-${next}.exe`;
if (!existsSync(join(outDir, installerName))) {
	abort(`No installer was produced at ${OUT}/${installerName}. See the errors above.`);
}

const manifestName = 'latest.yml';
if (!existsSync(join(outDir, manifestName))) {
	abort(
		`The installer was built but ${manifestName} was not.\n` +
			'  Without it nobody gets the update. See the errors above.'
	);
}

/**
 * The blockmap lets an update download only the parts that changed, instead
 * of the whole 92 MB installer. It needs to be present for both the installed
 * version and the new one, so it only starts paying off once two releases in
 * a row have carried it.
 */
const blockmapName = `${installerName}.blockmap`;

const artefacts = [join(outDir, installerName), join(outDir, manifestName)];
if (existsSync(join(outDir, blockmapName))) artefacts.push(join(outDir, blockmapName));

/* --------------------------------------------------------------- the commit */

// Before the release is created, so the tag it points at already exists.
if (existsSync(join(root, '.git'))) {
	git('add', '-A');

	// Nothing staged is fine — the changes may already have been committed.
	if (spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: root }).status !== 0) {
		if (git('commit', '-m', `Release ${next}`).status !== 0) {
			abort('Could not commit the version bump. Nothing was released.');
		}
	}

	// Annotated, so `push --follow-tags` actually carries it. A retry of a release that already
	// made its commit keeps the tag it made then.
	if (spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/v${next}`], { cwd: root }).status !== 0) {
		git('tag', '-a', `v${next}`, '-m', `Catalog ${next}`);
	}

	if (git('push', '--follow-tags').status !== 0) {
		console.log('\n(The push failed. Push when you can — the build itself is fine.)');
	}
} else {
	console.log('\n(Not a git repository yet, so nothing was committed.)');
}

/* ---------------------------------------------------------------- the upload */

/** Reads GH_TOKEN out of .env without needing a package to do it. */
function tokenFromEnvFile() {
	const file = join(root, '.env');
	if (!existsSync(file)) return '';

	for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
		const match = /^\s*(?:GH_TOKEN|GITHUB_TOKEN)\s*=\s*(.+?)\s*$/.exec(line);
		if (match) return match[1].replace(/^["']|["']$/g, '');
	}
	return '';
}

const token = process.env.GH_TOKEN || tokenFromEnvFile();
const { owner, repo } = manifest.build.publish[0];
const tag = `v${next}`;
const downloadButtons = releaseDownloads({ owner, repo, tag, version: next, installerName });

/** What GitHub says when a token is missing the one permission that matters. */
function explain(status, body) {
	if (status === 403 && /not accessible by personal access token/i.test(body)) {
		return (
			'Your GH_TOKEN is missing permission to publish.\n' +
			'  Open https://github.com/settings/tokens?type=beta, edit the token, and set\n' +
			`    Repository access : Only select repositories -> ${repo}\n` +
			'    Permissions       : Repository permissions -> Contents -> Read and write\n' +
			'  Save it, then run this again.'
		);
	}

	if (status === 401) return 'GitHub rejected the token. It may have expired — make a new one.';
	if (status === 404) {
		return `GitHub can't see github.com/${owner}/${repo}. Check the repo exists and the token can reach it.`;
	}

	return `GitHub said ${status}: ${body.slice(0, 300)}`;
}

async function upload() {
	const api = (path, init = {}) =>
		fetch(`https://api.github.com${path}`, {
			...init,
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: 'application/vnd.github+json',
				'X-GitHub-Api-Version': '2022-11-28',
				...init.headers
			}
		});

	// Reuse the release if this version has been attempted before, so a failed
	// upload can simply be run again.
	let release;
	const found = await api(`/repos/${owner}/${repo}/releases/tags/${tag}`);

	if (found.ok) {
		release = await found.json();
	} else {
		const created = await api(`/repos/${owner}/${repo}/releases`, {
			method: 'POST',
			body: JSON.stringify({
				tag_name: tag,
				name: `Catalog ${next} — ${releaseTitle}`,
				body: `${notes}

---

### Download Catalog

${downloadButtons}

**Windows** — Download **Catalog-Setup-${next}.exe** below. Copies already installed update themselves.

**Mac** — Copies from 3.2 on update themselves (Settings → Updates). To install Catalog for the first time, download the **.dmg** once it appears (built automatically), drag Catalog into Applications, then open Terminal and run:
\`\`\`
xattr -cr /Applications/Catalog.app
\`\`\`

**Linux** — Download the **.AppImage** once it appears (built automatically), make it runnable (\`chmod +x Catalog-*.AppImage\`) and open it. It updates itself like the Windows copy.`
			})
		});

		if (!created.ok) throw new Error(explain(created.status, await created.text()));
		release = await created.json();
	}

	// A release holds exactly this version's files. Anything else in there is
	// left over from a failed attempt and would only confuse an updater - except the Mac and Linux
	// files the workflows upload to the same release, which this script doesn't build and must keep.
	const keeping = new Set(artefacts.map((file) => basename(file)));
	const otherPlatform = (name) =>
		name.startsWith(`Catalog-${next}-mac.`) ||
		name.startsWith(`Catalog-${next}-linux-`) ||
		name === 'latest-mac.yml' ||
		name === 'latest-linux.yml';
	for (const asset of release.assets ?? []) {
		if (!keeping.has(asset.name) && !otherPlatform(asset.name)) {
			console.log(`  removing stale ${asset.name}`);
			await api(`/repos/${owner}/${repo}/releases/assets/${asset.id}`, { method: 'DELETE' });
		}
	}

	for (const file of artefacts) {
		const name = basename(file);
		const body = readFileSync(file);

		// Replace rather than fail when a half-finished attempt left one behind.
		const clash = (release.assets ?? []).find((asset) => asset.name === name);
		if (clash) await api(`/repos/${owner}/${repo}/releases/assets/${clash.id}`, { method: 'DELETE' });

		process.stdout.write(`  uploading ${name} (${(body.length / 1048576).toFixed(1)} MB)… `);

		const sent = await fetch(
			`https://uploads.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
			{
				method: 'POST',
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/octet-stream',
					'Content-Length': String(body.length)
				},
				body
			}
		);

		if (!sent.ok) {
			console.log('failed');
			throw new Error(explain(sent.status, await sent.text()));
		}

		console.log('done');
	}

	return release.html_url;
}

console.log(`\n${'-'.repeat(52)}`);

if (!token) {
	console.log(`\nBuilt ${next}, but nothing was uploaded — there's no GH_TOKEN in .env.`);
	console.log(`\nTo publish it by hand, make a release tagged ${tag} at`);
	console.log(`  https://github.com/${owner}/${repo}/releases/new`);
	console.log(`and attach BOTH of these from the ${OUT} folder:`);
	console.log(`  ${installerName}`);
	console.log(`  ${manifestName}`);
	console.log(`\nPaste this into the release description to add the download buttons:\n${downloadButtons}`);
	console.log('\nThe .yml is what tells an installed Catalog that a new version exists.');
	process.exit(0);
}

console.log(`\n— Publishing ${tag} —`);

try {
	const url = await upload();
	console.log(`\nReleased ${next}. Everyone gets it the next time they open Catalog.`);
	console.log(`\n  ${url}\n`);
} catch (error) {
	console.error(`\n${error.message}`);
	console.error(
		`\nThe build is fine and still on disk — rerun \`npm run release -- ${next}\` once that's sorted,\n` +
			`or upload ${installerName} and ${manifestName} from ${OUT} by hand.\n`
	);
	process.exit(1);
}
