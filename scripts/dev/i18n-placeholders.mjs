// Every translation must keep the English line's {x}/{y}… placeholders (each once). Lists the ones that don't.
// node scripts/dev/i18n-placeholders.mjs [--fix]   (--fix drops the broken entries, so they show in English)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const dir = 'src/lib/i18n/more/';
const english = JSON.parse(readFileSync(dir + 'lines.ts', 'utf8').replace(/^[\s\S]*?export default /, '').replace(/ as string\[\];\s*$/, ''));
const holes = (s) => (s.match(/\{[a-z]\}/g) ?? []).sort().join('');
const fix = process.argv.includes('--fix');
let bad = 0;
for (const file of readdirSync(dir).filter((f) => /^[a-z]+-\d+\.ts$/.test(f))) {
	const src = readFileSync(dir + file, 'utf8');
	const kept = src.split('\n').filter((line) => {
		const m = line.match(/^\t(\d+): ("(?:[^"\\]|\\.)*"),?\s*$/);
		if (!m) return true;
		const to = JSON.parse(m[2]);
		const from = english[Number(m[1])];
		if (from !== undefined && holes(from) === holes(to)) return true;
		bad++;
		console.log(`${file} ${m[1]}: ${JSON.stringify(from)} → ${JSON.stringify(to)}`);
		return !fix;
	});
	if (fix) writeFileSync(dir + file, kept.join('\n'));
}
console.log('mismatched', bad);
