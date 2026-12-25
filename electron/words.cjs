/**
 * The desktop program's own texts (the right-click menu, its questions and notices, the YouTube
 * window) in the language of the page in Catalog's window. The page has the dictionaries: it asks for
 * LINES and sends them back in its language (src/lib/i18n/outsidePages.ts). They're kept in
 * words.json, for what's said before a page has loaded.
 *
 * A new text: say('…') where it's shown, the line in LINES, and its translations
 * (scripts/dev/i18n-add.mjs). scripts/dev/translate-test.mjs checks all three.
 */
const fs = require('node:fs');

const LINES = [
	'Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all', 'Copy image', 'Cancel', 'Close',
	'Back to Catalog', 'Back to YouTube', 'Open link in new tab', 'Copy link address',
	'Picture in picture (Ctrl+Shift+P)', 'New tab (Ctrl+T)', 'Close tab (Ctrl+W)', 'Playing in picture-in-picture',
	'Signing in to YouTube…', 'Signing in needs Microsoft Edge or Google Chrome on this computer.', "The sign-in window couldn't be opened.",
	'AllAnime check', 'Tick the box to play this from AllAnime.', 'Cloudflare turned that down (error {x}). It will ask again in a few seconds.',
	'Something went wrong in Catalog', "Catalog can't find its library",
	'Connect the drive your library is on, then open Catalog again. No new library was made.',
	"Choose a drive or folder for Catalog's data", "Move Catalog's data?", 'New folder: {x}',
	'Catalog closes while it copies. The original files stay where they are.', 'Restart and copy', "Catalog's data wasn't moved",
	"Choose a folder outside Catalog's own folders.", 'There is already a Catalog folder there. Choose another place.',
	"Catalog couldn't close its library. Nothing was moved.", "Your library isn't in its folder. Nothing was moved.",
	"A file didn't copy correctly. Nothing was moved.", "The copy of your library isn't right. Nothing was moved.",
	"Catalog's folder has a link or a file that can't be copied. Nothing was moved.", 'Part of your library is damaged. Nothing was moved.',
	"There isn't enough room there. Nothing was moved.", "Catalog isn't allowed to write there. Choose another place.",
	'Moving Catalog to your account…', 'Windows will ask for permission once. Catalog opens again by itself.',
	'Updating Catalog', 'Catalog opens again when the update is finished.', "Catalog wasn't updated",
	"The library didn't close in time. Try again when nothing is playing."
];

let file = '';
let words = {};

/** Only the lines above, and only texts. */
const known = (sent) => Object.fromEntries(LINES.map((line) => [line, sent?.[line]]).filter(([, to]) => typeof to === 'string' && to && to.length < 400));

/** Where the words are kept from one start to the next. */
function keepWordsIn(path) {
	file = path;
	try {
		words = known(JSON.parse(fs.readFileSync(file, 'utf8')));
	} catch {}
}

/** The page's language, line by line. */
function learnWords(sent) {
	const next = known(sent);
	if (JSON.stringify(next) === JSON.stringify(words)) return;
	words = next;
	try {
		fs.writeFileSync(file, JSON.stringify(words));
	} catch {}
}

/** A line in the page's language, English while that isn't known. `{x}` is filled in from `values`. */
const say = (line, values = {}) => (words[line] ?? line).replace(/\{(\w)\}/g, (hole, name) => values[name] ?? hole);

/** The same for a page written here (which way it reads is up to the page: dir="auto"). */
const sayHtml = (line, values) => say(line, values).replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

module.exports = { LINES, keepWordsIn, learnWords, say, sayHtml };
