// Catalog in other languages (src/lib/i18n): the dictionaries are whole, dates and counts and lines in parts come out
// right, and names are left alone.  node scripts/dev/translate-test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as dates from '../../src/lib/dates.ts';
import offlineLines from '../../src/lib/i18n/offlineLines.ts';
import { fileNow, fileOf, holes, readWords, samePlaces } from './i18n-add.mjs';
import { codes, inLanguage, speak } from './i18n-load.mjs';

const all = Object.fromEntries(codes.map((code) => [code, readWords(code)]));
assert.equal(codes.length, 12);
for (const code of codes) {
	assert.equal(fileNow(code), fileOf(code, all[code]), `words/${code}.ts was changed by hand (a line twice, or out of order): use i18n-add.mjs`);
	for (const [line, other] of Object.entries(all[code])) {
		assert.ok(other.trim(), `${code} has nothing for "${line}"`);
		assert.equal(holes(other), holes(line), `${code} puts something else in: ${line} / ${other}`);
		assert.ok(samePlaces(line, other), `${code} has the bold words somewhere else: ${line} / ${other}`);
		assert.doesNotMatch(line, /[a-z]\{[a-z]\}(?= |$)/, `half a word is put in here, which only works in English: ${line}`);
	}
}
// (A name is only in the languages that write it their own way.)
const inEvery = Object.keys(all.de).filter((line) => codes.every((code) => line in all[code])).length;
assert.ok(inEvery > 5000, `only ${inEvery} lines are in every language`);
console.log(`PASS ${inEvery} lines in all twelve languages, each with the same things to fill in`);

// What's said outside Catalog's pages goes by a list of its own: each line on it is used and translated, and nothing's
// said that isn't on it.
const require = createRequire(import.meta.url);
const program = readdirSync('electron').filter((name) => /\.cjs$/.test(name) && name !== 'words.cjs').map((name) => `electron/${name}`);
for (const [list, lines, files] of [['electron/words.cjs', require('../../electron/words.cjs').LINES, program], ['src/lib/i18n/offlineLines.ts', offlineLines, ['static/offline.html']]]) {
	const said = files.map((file) => readFileSync(file, 'utf8')).join('\n');
	for (const line of lines) {
		assert.ok(said.includes(`'${line}'`) || said.includes(`"${line}"`), `${list}: nothing says "${line}"`);
		for (const code of codes) assert.ok(line in all[code], `${code} has no "${line}" (${list})`);
	}
	for (const [, , line] of said.matchAll(/\bsay(?:Html)?\((['"])(.+?)\1[,)]/g)) assert.ok(lines.includes(line), `"${line}" isn't in ${list}`);
}
// (Why Catalog's data couldn't be moved: whole sentences in dataLocation.cjs.)
for (const [, , line] of readFileSync('electron/dataLocation.cjs', 'utf8').matchAll(/(['"])([A-Z](?:(?!\1).)+\.)\1/g)) assert.ok(require('../../electron/words.cjs').LINES.includes(line), `"${line}" isn't in electron/words.cjs`);
console.log('PASS the desktop program and the phone app’s offline page say only lines that are translated');

/** Each line, and what German, Japanese and Spanish (Latin America) make of it: null is left as it is. */
const LINES = {
	// Capitals, apostrophes, what's around the words.
	Settings: ['Einstellungen', '設定', 'Ajustes'],
	settings: ['Einstellungen', '設定', 'ajustes'],
	'+ Add': ['+ Hinzufügen', '+ 追加', '+ Agregar'],
	// Counts.
	'18 episodes': ['18 Folgen', '18話', '18 episodios'],
	'1 episode': ['1 Folge', '1話', '1 episodio'],
	'3 of 11': ['3 von 11', '11件中3件', '3 de 11'],
	'3 days ago': ['vor 3 Tagen', '3日前', 'hace 3 días'],
	'in 3 days': ['in 3 Tagen', '3日後', 'en 3 días'],
	// Line by line between dots, and the parts inside a line.
	'2015 · TV Shows · 18 episodes': ['2015 · Serien · 18 Folgen', '2015 · テレビ番組 · 18話', '2015 · Series · 18 episodios'],
	'S3E13 · 9 min left': ['S3E13 · noch 9 Min.', 'S3E13 · 残り9分', 'S3E13 · quedan 9 min'],
	'Hide the Movies card': ['Karte „Filme“ ausblenden', '映画カードを隠す', 'Ocultar la tarjeta Películas'],
	'Edited Dec 8': ['Bearbeitet 8. Dez.', '12月8日に編集', 'Editado 8 dic'],
	// Bold words, a name or a link inside a sentence.
	'Press <Home> on the remote and open <>.': ['Drücke auf der Fernbedienung <Home> und öffne <>.', 'リモコンの<ホーム>を押して、<>を開きます。', 'Presiona <Inicio> en el control remoto y abre <>.'],
	'<3> of 12 watched': ['<3> von 12 gesehen', '<3>/12件を視聴済み', '<3> de 12 vistos'],
	'Choose <Continue> below. Fire TV\'s settings open.': ['Wähle unten <Weiter>. Die Einstellungen von Fire TV öffnen sich.', '下の<続ける>を選びます。Fire TVの設定が開きます。', 'Elige <Continuar> abajo. Se abren los ajustes de Fire TV.'],
	'<Settings> and <Home>': null,
	// Days and times.
	'Dec 11, 2026': ['11. Dez. 2026', '2026年12月11日', '11 dic 2026'],
	'December 2026': ['Dezember 2026', '2026年12月', 'diciembre de 2026'],
	'9:41 PM': ['21:41', '21:41', '9:41 p.m.'],
	'6 PM': ['18 Uhr', '18時', '6 p.m.'],
	'Dec 11, 2026, 9:41 PM': ['11. Dez. 2026, 21:41', '2026年12月11日 21:41', '11 dic 2026, 9:41 p.m.'],
	// A language's name, from the browser's own list (subtitles come in all of them).
	Estonian: ['Estnisch', 'エストニア語', 'Estonio'],
	// A title's or a person's name that is a word of Catalog's as well.
	'Play Home': ['Home abspielen', 'Homeを再生', 'Reproducir Home'],
	'More like Friends': ['Mehr wie Friends', 'Friendsに似た作品', 'Más como Friends'],
	'Watching as Friends. Change': ['Du schaust als Friends. Ändern', 'Friendsとして視聴中。変更', 'Viendo como Friends. Cambiar'],
	'Watching as Me. Change': ['Du schaust als Ich. Ändern', '自分として視聴中。変更', 'Viendo como Yo. Cambiar'],
	'Remove "Home" from your library?': ['„Home“ aus deiner Bibliothek entfernen?', '「Home」をライブラリから削除しますか？', '¿Quitar "Home" de tu biblioteca?'],
	'Home vs Friends': ['Home gegen Friends', 'Home vs Friends', 'Home contra Friends'],
	'S2 E12 · Home': ['S2 E12 · Home', 'S2 E12 · Home', 'T2 E12 · Home'],
	'S2E12 · Watched': ['S2E12 · Gesehen', 'S2E12 · 視聴済み', 'T2E12 · Visto'],
	'S2E4 · Up next': ['S2E4 · Als Nächstes', 'S2E4 · 次', 'T2E4 · A continuación'],
	'S3E13 · 9 min left': ['S3E13 · noch 9 Min.', 'S3E13 · 残り9分', 'T3E13 · quedan 9 min'],
	// (One full stop after a short month, which brings its own.)
	"You're caught up. Next episode Jan 21.": ['Du bist auf dem Laufenden. Nächste Folge 21. Jan.', '最新話まで視聴済みです。次のエピソードは1月21日。', 'Estás al día. Próximo episodio 21 ene.'],
	'Ann left the room': ['Ann hat den Raum verlassen', 'Ann がルームを出ました', 'Ann salió de la sala'],
	// A title with words of Catalog's in it, somebody's writing.
	'House of the Dragon': null,
	'Save the Last Dance': null,
	'10 Things I Hate About You': null,
	'The Last of Us': null,
	'3 Body Problem': null,
	'Dr. Stone: Science Future': null,
	'Open the door and run.': null,
	'I watched it with friends. The movie was better than the show.': null
};
for (const [at, code] of ['de', 'ja', 'es'].entries()) {
	await speak(code);
	for (const [line, said] of Object.entries(LINES)) assert.equal(inLanguage(line)?.replaceAll(' ', ' ') ?? null, said?.[at] ?? null, `${code}: ${line}`);
	assert.equal(inLanguage("Couldn’t save it."), inLanguage("Couldn't save it."), 'a curly apostrophe is the same line');
}
console.log('PASS counts, parts, days and times come out the language’s own way; names and people’s writing stay');

// Every way Catalog writes a day (dates.ts), at times that are easy to get wrong.
// (A short weekday is only ever shown with its time: live.ts.)
const WRITTEN = [...Object.entries(dates).filter(([name]) => !['daysBetween', 'relativeDay', 'shortWeekday'].includes(name)), ['weekday and time', (when) => `${dates.shortWeekday(when)} ${dates.clock(when)}`]];
assert.ok(WRITTEN.length >= 12);
const MOMENTS = [new Date(2026, 0, 1, 0, 5), new Date(2026, 4, 31, 12, 0), new Date(2024, 1, 29, 23, 59), new Date(2026, 11, 31, 11, 30)];
const DIGITS = { ar: '٠١٢٣٤٥٦٧٨٩', hi: '०१२३४५६७८९' };
for (const code of codes) {
	await speak(code);
	for (let day = 1; day <= 28; day++) {
		const line = dates.relativeDay(`2026-02-${String(day).padStart(2, '0')}`, '2026-02-14');
		assert.ok(inLanguage(line), `${code} doesn't know ${line}`);
	}
	for (const [name, write] of WRITTEN) {
		for (const when of MOMENTS) {
			const line = write(when);
			// ("May" is a word as well: it's looked up like one.)
			const said = inLanguage(line);
			assert.ok(said, `${code} doesn't know ${name}: ${line}`);
			const plain = [...said].map((one) => (DIGITS[code]?.includes(one) ? DIGITS[code].indexOf(one) : one)).join('');
			if (/20\d\d/.test(line)) assert.ok(plain.includes(line.match(/20\d\d/)[0]), `${code} lost the year of ${line}: ${said}`);
			if (name === 'shortDate' || name === 'fullDate') assert.match(plain, new RegExp(`(?<!\\d)0?${when.getDate()}(?!\\d)`), `${code} has another day for ${line}: ${said}`);
		}
	}
}
console.log(`PASS every way a day or time is written (${WRITTEN.length}) is read in all twelve languages`);

// What a line is filled with stays, whatever it is, and nothing is left to fill in.
const FILL = { n: '7', m: '12', d: 'Dec 11, 2026', l: 'Ann and Ben', k: 'Ann and Ben' };
let tried = 0;
for (const code of codes) {
	await speak(code);
	const refused = [];
	for (const line of Object.keys(all[code]).filter((one) => one.includes('{'))) {
		const said = inLanguage(line.replace(/\{([a-z])\}/g, (_, name) => FILL[name] ?? 'Violet Evergarden'));
		tried++;
		if (!said) refused.push(line);
		else {
			assert.ok(!/\{[a-z]\}/.test(said), `${code}: ${line} came out as ${said}`);
			if (/\{[s-z]\}/.test(line)) assert.ok(said.includes('Violet Evergarden'), `${code} lost the name in ${line}: ${said}`);
		}
	}
	// ("{x} of {y}" with two names is a title as well: "House of the Dragon".)
	assert.ok(refused.length <= 6, `${code} never uses: ${refused.join(' / ')}`);
}
console.log(`PASS ${tried} lines with a name, number or day in them`);
