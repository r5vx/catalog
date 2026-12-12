// Checks the translation parts in src/lib/i18n/more/: blocks whose "#N" count doesn't match
// (those lines would stay English), and how many lines each language has.
// node scripts/dev/i18n-check.mjs [code]
import { readFileSync, readdirSync } from 'node:fs';
const dir = 'src/lib/i18n/more/';
const english = JSON.parse(readFileSync(dir + 'lines.ts', 'utf8').replace(/^[\s\S]*?export default /, '').replace(/ as string\[\];\s*$/, ''));
const only = process.argv[2];
const totals = {};
for (const file of readdirSync(dir).filter((f) => /^[a-z]+-\d+\.ts$/.test(f)).sort()) {
	const code = file.split('-')[0];
	if (only && code !== only) continue;
	const src = readFileSync(dir + file, 'utf8');
	let kept = 0;
	const m = src.match(/from: (\d+), lines: `([\s\S]*)` \}/);
	if (!m) {
		kept = (src.match(/^\t\d+: /gm) ?? []).length;
	} else {
		let at = Number(m[1]);
		let block = 0;
		for (const raw of m[2].split('\n')) {
			const check = raw.match(/^#(\d+)$/);
			if (!check) { if (raw.trim()) block++; at++; continue; }
			if (Number(check[1]) === at) kept += block;
			else console.log(`${file}: block ending #${check[1]} counted to ${at} (${block} lines dropped)`);
			at = Number(check[1]);
			block = 0;
		}
	}
	totals[code] = (totals[code] ?? 0) + kept;
}
console.log('English lines', english.length);
for (const [code, n] of Object.entries(totals)) console.log(code, n);
