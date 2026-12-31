/**
 * Catalog's lines that some language has no translation for, or only half of one:
 *
 *   node scripts/dev/i18n-missing.mjs          the ones added since the last release (none is what you want)
 *   node scripts/dev/i18n-missing.mjs --all    every one (names like Showbox and Fire TV are in there too)
 *
 * It reads the lines out of the code (i18n-extract.mjs) and asks the app's own translate.ts for each, in every
 * language, the way the app does: whole, then part by part between " · ". A hole ("{x} of {y}") is tried with a name,
 * a number and a day in it. The owner's own pages and /api/diagnostics are left in English.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWords } from './i18n-add.mjs';
import { codes, inLanguage, speak } from './i18n-load.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = mkdtempSync(join(tmpdir(), 'catalog-lines-'));
const all = process.argv.includes('--all');

/** Every line in the code under this folder, with the files it's in. */
function linesIn(folder, name) {
	const out = join(scratch, `${name}.json`);
	execFileSync(process.execPath, ['--no-warnings', join(root, 'scripts', 'dev', 'i18n-extract.mjs'), folder, out], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
	return JSON.parse(readFileSync(out, 'utf8'));
}

const now = linesIn(root, 'now');
let before = {};
if (!all) {
	const release = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], { cwd: root, encoding: 'utf8' }).trim();
	execFileSync('git', ['archive', '--output', join(scratch, 'before.tar'), release, 'src'], { cwd: root });
	execFileSync('tar', ['-xf', 'before.tar'], { cwd: scratch });
	before = linesIn(scratch, 'before');
}

/**
 * The parts of a line the app translates one by one, without the ones that are only a name or a number. (A sentence
 * with bold words in it, "Press <Home>.", is one line: only when it's in no language are its parts what's shown.)
 */
const partsOf = (line) => line.split(line.includes('<') ? /[<>]/ : / (?:·|—|–|\|) /).map((part) => part.trim()).filter((part) => /[A-Za-z]{2}/.test(part.replace(/\{[a-z]\}/g, '')));
const filled = (line) => ['Violet Evergarden', '12', 'Ann', 'Oct 8, 2026'].map((word) => line.replace(/\{[a-z]\}/g, word));
/** English words left standing, ones the language's own lines never use: a pattern caught half of the line. */
const smallWords = (text) => text.match(/(?<![\p{L}'.-])[a-z]{3,}(?![\p{L}'.-])/gu) ?? [];
let ownWords = new Set();
function translated(line) {
	return filled(line).some((text) => {
		const other = inLanguage(text);
		if (!other) return false;
		const left = new Set(smallWords(other));
		return !smallWords(line).some((word) => left.has(word) && !ownWords.has(word));
	});
}

/** The owner's own pages; and names as Live TV's sites write them, with why one didn't answer (for diagnostics). Countries are shown through places.ts. */
const ENGLISH_ONLY = /settings\/owner\/|ServerUse|api\/diagnostics|server\/(liveCountries|liveSite|sameGame|teamNames|youtubeTranscript|livePlaylist|asr)|sources\/(cdnlivetv|daddylive|ondemand|streamfree|tdtchannels|thetvapp)/;
/** Said in a saved file's name only: "Title - Chapter 5 (2 pages missing).cbz", "… (1 of 2).jpg". */
const IN_A_FILES_NAME = new Set(['({x} page missing)', '({x} pages missing)', '{x} ({y}{z} of {w})']);
/** The friends server's answers to what no page asks, or only the owner's. */
const NO_PAGE_ASKS = new Set(['A socket only', 'Ask whom?', 'Confirm which account to delete', 'Enough reports for today', 'Missing recommendation details', 'Missing tkey', 'No address', 'No profile picked', 'No such report', 'Not the owner', 'Pick who is watching first.', 'Read what?', 'Say what?', "That date can't be a join date", 'To whom?', 'Too big, or no key', 'Watching what?']);
/** What a room is told (watchTogether.svelte.ts, WAITS): on screen it's a whole line, "{t} is switching copies…". */
const TOLD_TO_A_ROOM = new Set(['is loading the video', 'is switching copies', 'is switching to the sharpest copy', 'is on another page']);
// ("arrow-down" is an icon's name.)
const wanted = Object.keys(now).filter((line) => !(line in before) && !IN_A_FILES_NAME.has(line) && !NO_PAGE_ASKS.has(line) && !TOLD_TO_A_ROOM.has(line) && !/^[a-z0-9]+(-[a-z0-9]+)+$/.test(line) && !now[line].every((file) => ENGLISH_ONLY.test(file)));
const without = new Map();
const lacks = (part, code, line) => without.set(part, { codes: new Set([...(without.get(part)?.codes ?? []), code]), files: new Set([...(without.get(part)?.files ?? []), ...now[line]]) });
for (const code of codes) {
	await speak(code);
	ownWords = new Set(Object.values(readWords(code)).flatMap((words) => words.toLowerCase().match(/\p{L}+/gu) ?? []));
	for (const line of wanted) {
		if (translated(line)) continue;
		for (const part of partsOf(line)) if (!translated(part)) lacks(part, code, line);
	}
}
for (const [part, { codes: missing, files }] of without) console.log(`${missing.size === codes.length ? 'all' : [...missing].join(' ')}\t${JSON.stringify(part)}\t${[...files].slice(0, 2).join(', ')}`);
console.log(`${wanted.length} ${all ? '' : 'new '}lines, ${without.size} of them not translated in some language`);
rmSync(scratch, { recursive: true, force: true });
process.exit(without.size && !all ? 1 : 0);
