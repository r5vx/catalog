/**
 * How much code each page needs before it works, after `npm run build`: its own, the layouts' above it, and all that
 * those import. What a page only asks for later (the player's DASH library, a language) isn't counted.
 *
 *   node scripts/dev/page-weight.mjs               every page, heaviest first
 *   node scripts/dev/page-weight.mjs /settings     what one page is made of, file by file
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.svelte-kit', 'output');
const manifest = JSON.parse(readFileSync(join(out, 'client/.vite/manifest.json'), 'utf8'));
const app = readFileSync(join(out, 'client', manifest[Object.keys(manifest).find((key) => key.endsWith('client-optimized/app.js'))].file), 'utf8');
/** "/settings": [the page's number, [its layouts']], as the browser gets it. */
const routes = new Function(`return ${app.match(/\{["'`]\/["'`]:\[[\s\S]*?\]\}/)[0]}`)();
const nodeKey = (number) => Object.keys(manifest).find((key) => new RegExp(`client-optimized/nodes/${number}\\.js$`).test(key));

const size = (file) => {
	const raw = statSync(join(out, 'client', file)).size;
	return { raw };
};
function closure(keys) {
	const seen = new Set();
	const visit = (key) => {
		if (!key || seen.has(key)) return;
		seen.add(key);
		for (const next of manifest[key].imports ?? []) visit(next);
	};
	keys.forEach(visit);
	return [...seen];
}
const entries = Object.keys(manifest).filter((key) => /client-optimized\/app\.js$|runtime\/client\/entry\.js$/.test(key));
const kb = (bytes) => `${(bytes / 1024).toFixed(0).padStart(6)} KB`;
const rows = Object.entries(routes).map(([route, [page, layouts = []]]) => {
	const keys = closure([...entries, nodeKey(0), ...layouts.filter((n) => n !== undefined).map(nodeKey), nodeKey(page < 0 ? ~page : page)]);
	return { route: route.replace(/\/\([^)]*\)/g, ''), keys, raw: keys.reduce((sum, key) => sum + size(manifest[key].file).raw, 0) };
});
const wanted = process.argv[2];
if (wanted) {
	const row = rows.find((one) => one.route === wanted);
	if (!row) throw new Error(`No page ${wanted}. There are: ${rows.map((one) => one.route).join(' ')}`);
	console.log(`${wanted}: ${kb(row.raw).trim()} in ${row.keys.length} files`);
	for (const key of row.keys.sort((a, b) => size(manifest[b].file).raw - size(manifest[a].file).raw).slice(0, 25)) console.log(`${kb(size(manifest[key].file).raw)}  ${manifest[key].name ?? ''}  ${key}`);
} else {
	for (const row of rows.sort((a, b) => b.raw - a.raw)) console.log(`${kb(row.raw)}  ${row.route}`);
}
