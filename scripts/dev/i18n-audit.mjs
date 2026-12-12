// Each language's lines left untranslated or kept the same as the English (node scripts/dev/i18n-audit.mjs . out.json).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const dir = path.join(root, 'src/lib/i18n');
const load = async (f) => (await import(pathToFileURL(f).href)).default;
const english = await load(path.join(dir, 'more/lines.ts'));
function numbered(part) {
	if (!('lines' in part) || typeof part.lines !== 'string') return part;
	const out = {}; let at = part.from; let block = [];
	for (const raw of part.lines.split('\n')) {
		const check = raw.match(/^#(\d+)$/);
		if (!check) { if (raw.trim()) block.push([at, raw.trim()]); at++; continue; }
		if (Number(check[1]) === at) for (const [i, to] of block) out[i] = to;
		at = Number(check[1]); block = [];
	}
	return out;
}
const codes = fs.readdirSync(path.join(dir, 'dict')).map((f) => f.replace('.ts', ''));
const firstEn = await load(path.join(dir, 'dict/es.ts'));
const allEnglish = [...new Set([...Object.keys(firstEn), ...english])];
const result = {};
for (const code of codes) {
	const dict = { ...(await load(path.join(dir, `dict/${code}.ts`))) };
	const parts = fs.readdirSync(path.join(dir, 'more')).filter((f) => f.startsWith(code + '-'));
	for (const p of parts) { const part = numbered(await load(path.join(dir, 'more', p))); for (const [at, to] of Object.entries(part)) { const from = english[Number(at)]; if (from && to && !(from in dict)) dict[from] = to; } }
	const same = Object.entries(dict).filter(([k, v]) => k === v && /[a-z]{3}/i.test(k)).map(([k]) => k);
	const missing = allEnglish.filter((k) => !(k in dict));
	result[code] = { total: Object.keys(dict).length, same, missing };
}
fs.writeFileSync(process.argv[3], JSON.stringify(result, null, 1));
for (const [c, r] of Object.entries(result)) console.log(c, 'translated', r.total, 'same-as-English', r.same.length, 'missing', r.missing.length);
