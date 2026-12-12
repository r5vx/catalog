// Collects every line of Catalog's own wording: template text runs, the translated attributes, and
// UI-looking string literals in scripts. Writes lines.json: { line: [files] }.
import { parse } from 'svelte/compiler';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
const root = process.argv[2];
const out = process.argv[3];
const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (!/node_modules|i18n|\.svelte-kit/.test(p)) walk(p); } else if (/\.(svelte|ts)$/.test(f) && !/\.d\.ts$|\.test\.ts$|\.worker\.ts$/.test(f)) files.push(p); } })(join(root, 'src'));
const lines = new Map();
const add = (s, file) => {
	s = s.replace(/\s+/g, ' ').trim();
	if (!s || s.length > 400 || !/[A-Za-z]{2}/.test(s)) return;
	const fixed = s.replace(/\{[a-z]\}/g, '');
	if (!/[A-Za-z]{2}/.test(fixed)) return;
	if (!lines.has(s)) lines.set(s, new Set());
	lines.get(s).add(relative(root, file).replace(/\\/g, '/'));
};
const NAMES = 'xyzwvu';
function runText(parts) {
	let n = 0, s = '';
	for (const p of parts) s += p.type === 'Text' ? p.data : `{${NAMES[Math.min(n++, 5)]}}`;
	return s;
}
const ATTR = new Set(['placeholder', 'title', 'aria-label', 'alt', 'label']);
const PROP_WORDS = new Set(['label', 'title', 'placeholder', 'hint', 'text', 'message', 'ariaLabel', 'description', 'heading', 'note', 'empty', 'submitLabel', 'confirmLabel', 'tooltip', 'what', 'detail', 'name', 'cancelLabel', 'okLabel', 'question', 'body']);
function walkFrag(frag, file) {
	if (!frag) return;
	let run = [];
	const flush = () => { if (run.some((p) => p.type === 'Text' && /[A-Za-z]/.test(p.data))) {
		// split at the edges: leading/trailing expressions stay in.
		add(runText(run), file);
		// also each plain text piece alone (a run may render separately when an {#if} splits it)
		for (const p of run) if (p.type === 'Text') add(p.data, file);
	}
	// Words inside the expressions too ({open ? 'Hide' : 'Show more'}).
	for (const p of run) if (p.type === 'ExpressionTag') literalsIn(p.expression, file);
	run = []; };
	for (const node of frag.nodes ?? []) {
		if (node.type === 'Text' || node.type === 'ExpressionTag') { run.push(node); continue; }
		flush();
		walkNode(node, file);
	}
	flush();
}
function walkNode(node, file) {
	if (!node || typeof node !== 'object') return;
	if (node.type === 'RegularElement' || node.type === 'Component' || node.type === 'SvelteElement' || node.type === 'SlotElement' || node.type === 'TitleElement' || node.type === 'SvelteHead') {
		if (node.name === 'style' || node.name === 'script' || node.name === 'code' || node.name === 'pre') return;
		for (const a of node.attributes ?? []) {
			if (a.type !== 'Attribute' || !(ATTR.has(a.name) || (node.type === 'Component' && PROP_WORDS.has(a.name)))) continue;
			const v = Array.isArray(a.value) ? a.value : [a.value];
			if (v.every((p) => p && (p.type === 'Text' || p.type === 'ExpressionTag'))) { if (v.some((p) => p.type === 'Text')) add(runText(v), file); }
			for (const p of v) if (p?.type === 'ExpressionTag') literalsIn(p.expression, file);
		}
		walkFrag(node.fragment, file);
		return;
	}
	for (const k of ['fragment', 'consequent', 'alternate', 'body', 'pending', 'then', 'catch', 'fallback']) if (node[k]) walkFrag(node[k], file);
	if (node.type === 'ExpressionTag' || node.type === 'HtmlTag') literalsIn(node.expression, file);
}
// String literals in an expression AST (template expressions like {x ? 'On' : 'Off'}).
function literalsIn(expr, file) {
	if (!expr || typeof expr !== 'object') return;
	if (expr.type === 'Literal' && typeof expr.value === 'string') return uiish(expr.value) && add(expr.value, file);
	if (expr.type === 'TemplateLiteral') { const s = expr.quasis.map((q, i) => q.value.cooked + (i < expr.expressions.length ? `{${NAMES[Math.min(i, 5)]}}` : '')).join(''); if (uiish(s)) add(s, file); }
	for (const k in expr) if (k !== 'loc' && k !== 'start' && k !== 'end' && k !== 'leadingComments' && k !== 'trailingComments') { const v = expr[k]; if (Array.isArray(v)) v.forEach((c) => literalsIn(c, file)); else if (v && typeof v === 'object' && v.type) literalsIn(v, file); }
}
const SQL = /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|WHERE|FROM|PRAGMA|JOIN)\b/;
function uiish(s) {
	const t = s.trim();
	if (t.length < 2 || t.length > 400) return false;
	if (!/[A-Za-z]/.test(t)) return false;
	if (/^[a-z0-9_\-.:\/#?&=%]+$/.test(t)) return false; // identifiers, paths, keys
	if (/https?:|\.(svelte|ts|js|json|png|jpe?g|css|html|m3u8|mp4|ico)\b|^\/|\\|=>|[{}<>;=]|^\.|^#|^--|\$\{/.test(t)) return false;
	if (SQL.test(t)) return false;
	if (/^[A-Z0-9_]+$/.test(t) && t.length > 1 && !/^[A-Z][a-z]/.test(t)) return /^[A-Z]{2,5}$/.test(t) ? false : false;
	if (!/\s/.test(t) && !/^[A-Z][a-z'’]+[.!?]?$/.test(t)) return false; // single word: only Capitalized
	if (/^[a-z]/.test(t) && !/\s/.test(t)) return false;
	return true;
}
// Script literals by a light scan (comments removed first).
function scriptLiterals(code, file) {
	code = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
	// drop console/log lines and imports
	code = code.split('\n').filter((l) => !/console\.(log|warn|error|info|debug)|^\s*import |^\s*export \* from|noteMainError|log\(/.test(l)).join('\n');
	const re = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
	let m;
	while ((m = re.exec(code))) {
		let s = m[1] ?? m[2] ?? m[3] ?? '';
		if (m[3] !== undefined) { let i = 0; s = s.replace(/\$\{[^}]*\}/g, () => `{${NAMES[Math.min(i++, 5)]}}`); }
		s = s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, ' ');
		if (uiish(s.replace(/\{[a-z]\}/g, 'X'))) add(s, file);
	}
}
for (const file of files) {
	const src = readFileSync(file, 'utf8');
	if (file.endsWith('.svelte')) {
		let ast;
		try { ast = parse(src, { modern: true }); } catch (e) { console.error('parse', file, e.message); continue; }
		walkFrag(ast.fragment, file);
		for (const sc of [ast.instance, ast.module]) if (sc) scriptLiterals(src.slice(sc.start, sc.end), file);
	} else scriptLiterals(src, file);
}
const obj = {};
for (const [k, v] of [...lines].sort((a, b) => a[0].localeCompare(b[0]))) obj[k] = [...v];
writeFileSync(out, JSON.stringify(obj, null, 1));
console.log('files', files.length, 'lines', lines.size);
