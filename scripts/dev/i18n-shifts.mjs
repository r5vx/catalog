// Finds stretches where a language's translations slid onto a neighbor's number: compares each
// translation's length (and placeholders) with its own English line and with the lines either side.
// node scripts/dev/i18n-shifts.mjs [--fix]  (--fix moves a clear stretch back and drops its edges)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const dir = 'src/lib/i18n/more/';
const english = JSON.parse(readFileSync(dir + 'lines.ts', 'utf8').replace(/^[\s\S]*?export default /, '').replace(/ as string\[\];\s*$/, ''));
const holes = (s) => (s.match(/\{[a-z]\}/g) ?? []).sort().join('');
const fix = process.argv.includes('--fix');
const byLang = {};
for (const file of readdirSync(dir).filter((f) => /^[a-z]+-\d+\.ts$/.test(f))) {
	const code = file.split('-')[0];
	for (const line of readFileSync(dir + file, 'utf8').split('\n')) {
		const m = line.match(/^\t(\d+): ("(?:[^"\\]|\\.)*"),?\s*$/);
		if (m) (byLang[code] ??= {})[Number(m[1])] = { to: JSON.parse(m[2]), file };
	}
}
for (const [code, t] of Object.entries(byLang)) {
	const keys = Object.keys(t).map(Number).sort((a, b) => a - b);
	const ratios = keys.map((k) => Math.log((t[k].to.length + 3) / (english[k].length + 3))).sort((a, b) => a - b);
	const mid = ratios[Math.floor(ratios.length / 2)];
	const cost = (k, e) => {
		if (e < 0 || e >= english.length) return 9;
		let c = Math.abs(Math.log((t[k].to.length + 3) / (english[e].length + 3)) - mid);
		if (holes(t[k].to) !== holes(english[e])) c += 3;
		return c;
	};
	// Rolling window of 6 present keys: a shift s fits much better than 0.
	const flagged = new Map();
	for (let i = 0; i + 6 <= keys.length; i++) {
		const win = keys.slice(i, i + 6);
		const same = win.reduce((a, k) => a + cost(k, k), 0);
		for (const s of [-1, 1]) {
			const moved = win.reduce((a, k) => a + cost(k, k + s), 0);
			if (moved < same * 0.45 && same - moved > 2.5) for (const k of win) flagged.set(k, s);
		}
	}
	if (!flagged.size) continue;
	const runs = [];
	for (const k of [...flagged.keys()].sort((a, b) => a - b)) {
		const last = runs.at(-1);
		if (last && k - last.to <= 3 && last.s === flagged.get(k)) last.to = k;
		else runs.push({ from: k, to: k, s: flagged.get(k) });
	}
	for (const r of runs) console.log(`${code} ${r.from}-${r.to} shifted ${r.s > 0 ? '+1 (each sits one line early)' : '-1 (each sits one line late)'}`);
	if (fix) {
		for (const r of runs) {
			const moved = {};
			for (const k of keys) if (k >= r.from && k <= r.to) { moved[k + r.s] = t[k]; delete t[k]; }
			for (const [k, v] of Object.entries(moved)) t[k] = v;
			// The edges can't be trusted either way.
			for (const k of [r.from - 1, r.from, r.from + r.s, r.to, r.to + r.s, r.to + 1]) delete t[k];
		}
		const files = {};
		for (const [k, v] of Object.entries(t)) (files[v.file] ??= []).push([Number(k), v.to]);
		for (const file of new Set(Object.values(byLang[code]).map((v) => v.file).concat(Object.keys(files)))) {
			const rows = (files[file] ?? []).sort((a, b) => a[0] - b[0]);
			const head = readFileSync(dir + file, 'utf8').split('\n')[0];
			writeFileSync(dir + file, `${head}\nexport default {\n${rows.map(([k, v]) => `\t${k}: ${JSON.stringify(v)},`).join('\n')}\n} as Record<number, string>;\n`);
		}
	}
}
