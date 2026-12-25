/**
 * Puts new or better translations in the dictionaries (src/lib/i18n/words/<language>.ts):
 *
 *   node scripts/dev/i18n-add.mjs rows.json         adds them, or puts them in place of what's there
 *   node scripts/dev/i18n-add.mjs --drop lines.json takes these English lines out again
 *
 * rows.json is a list of rows, each one line in English and then in every language, in this order:
 *
 *   [["Every country", "كل البلدان", "Alle Länder", "Todos los países", …], …]     (ar de es fr hi it ja ko pt ru tl zh)
 *
 * What's put in while Catalog runs is a hole, and every translation needs the same ones: {n} and {m} are numbers,
 * {d} a date or a time, {l} and {k} names one after another, {t} and {s} the name of a title or a person, which stays
 * as it is, any other letter some words. A sentence with bold words or a link in it is one line, "Press <Home> and open
 * <>." (<> is a name, left alone): those stay in that order, and a line that starts or ends with one does so in every
 * language.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'src', 'lib', 'i18n', 'words');
const NAMES = { ar: 'Arabic', de: 'German', es: 'Spanish', fr: 'French', hi: 'Hindi', it: 'Italian', ja: 'Japanese', ko: 'Korean', pt: 'Portuguese', ru: 'Russian', tl: 'Filipino', zh: 'Chinese' };
export const codes = Object.keys(NAMES);

const START = /^[\s\S]*?export default /;
export const readWords = (code) => JSON.parse(fileNow(code).replace(START, '').replace(/,\s*\} as Record<string, string>;\s*$/, '}'));

/** A dictionary's file: one line each, in the English line's order, so a line is easy to find and two alike stand together. */
export function fileOf(code, words) {
	const order = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : a < b ? -1 : 1);
	const lines = Object.keys(words).sort(order).map((line) => `\t${JSON.stringify(line)}: ${JSON.stringify(words[line])},`);
	return `/* Catalog in ${NAMES[code]}: its line in English, then in ${NAMES[code]}. New lines go in with scripts/dev/i18n-add.mjs. */\nexport default {\n${lines.join('\n')}\n} as Record<string, string>;\n`;
}
export const fileNow = (code) => readFileSync(join(folder, `${code}.ts`), 'utf8').replaceAll('\r\n', '\n');

export const holes = (line) => (line.match(/\{[a-z]\}/g) ?? []).sort().join('');
/** The bold words of a translation can take the places they have in the English line. */
export function samePlaces(line, other) {
	const [from, to] = [line, other].map((one) => one.split(/([<>])/));
	return from.length === to.length && to.every((part, i) => i % 2 ? part === from[i] : from[i].trim() || !part.trim());
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
	const drop = process.argv[2] === '--drop';
	const rows = JSON.parse(readFileSync(process.argv[drop ? 3 : 2], 'utf8'));
	const wrong = drop ? [] : rows.filter((row) => row.length !== codes.length + 1 || row.some((one) => typeof one !== 'string' || !one.trim() || holes(one) !== holes(row[0]) || !samePlaces(row[0], one)));
	if (wrong.length) {
		console.error(`Not added: ${wrong.length} rows have a language missing, or not the English line's holes or bold words.\n${wrong.map((row) => `  ${row.length - 1} translations: ${row[0]}${row.slice(1).filter((one) => holes(String(one)) !== holes(row[0]) || !samePlaces(row[0], String(one))).map((one) => `\n     ${one}`).join('')}`).join('\n')}`);
		process.exit(1);
	}
	if (readdirSync(folder).length !== codes.length) throw new Error(`There should be ${codes.length} files in ${folder}`);
	codes.forEach((code, at) => {
		const words = readWords(code);
		for (const row of rows) if (drop) delete words[row]; else words[row[0]] = row[at + 1];
		writeFileSync(join(folder, `${code}.ts`), fileOf(code, words));
	});
	console.log(`${rows.length} lines ${drop ? 'taken out of' : 'in'} ${codes.length} languages`);
}
