/**
 * Every line of Catalog's own wording, out of the code: node scripts/dev/i18n-extract.mjs <project> <out.json>
 * writes { line: [files] }. What's put in while it runs is a hole: "{x} is watching".
 *
 * It reads the code the way Svelte does, and follows what a line can say: {done ? 'Finished' : 'Started'} {when} gives
 * "Finished {x}" and "Started {x}". Code words, addresses and the like are left out where they show (see worded()).
 */
import { parse } from 'svelte/compiler';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join, relative } from 'node:path';

const [root, out] = process.argv.slice(2);
const files = readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
	.filter((one) => one.isFile() && /\.(svelte|ts)$/.test(one.name) && !/\.(d|test|worker)\.ts$/.test(one.name))
	.map((one) => join(one.parentPath, one.name))
	.filter((file) => !/[\\/]i18n[\\/]/.test(file));

const lines = new Map();
let file = '';
const HOLE = '\u0001';
/** Keeps a line, its holes named {x}, {y}… */
function keep(line) {
	let hole = 0;
	// (The other wording's own marks: altText.ts.)
	const words = line.replace(/\s+/g, ' ').trim().replace(/^alt:/, '').replace(/#\d+$/, '');
	const said = words.replaceAll(HOLE, () => `{${'xyzwvu'[Math.min(hole++, 5)]}}`);
	// (Addresses: "tailscale.com/download", "{x}/phone".)
	if (said.length > 700 || !/[A-Za-z]{2}/.test(words) || /^\S*[./][^\s.]\S*$/.test(said)) return;
	if (!lines.has(said)) lines.set(said, new Set());
	lines.get(said).add(relative(root, file).replace(/\\/g, '/'));
}

/** Styles, drawings, queries and what one program says to another. */
const CODE = /\b(serif|monospace|cursive|NOCASE|NULL|ASC|DESC|LIKE|GLOB|NOT IN|HTTP\/1|Bearer|SAPISID\w*)\b|(rgb|hsl|gradient|bezier|mix|shadow|scale|translate)\(|\((([a-z]+-)+[a-z]+|orientation|pointer|hover): |^(-?[a-z]+-)*[a-z]+: ?[a-z-]+$|^(font-family|background-image|filter|color|animation): |^M-?\d+ |\dpx\b|Xpx\b|Xrem\b|\bAS [a-zA-Z]+(,|$)|^[a-z0-9_]+(, ?\.?[a-z0-9_\[]+)+$|^(application|text)\/|^event: |-[A-Z][a-z]+[A-Z]\w+|^(pm|am|rm|xattr) -?\w+ |:String$|wdt:|^(strftime|datetime|julianday)\(/;

/** Whether a text in the code is something to read, not a code word, an address or a query. */
function worded(text) {
	const line = text.replaceAll(HOLE, 'X').trim();
	if (line.length < 2 || line.length > 700 || !/[A-Za-z]/.test(line)) return false;
	if (/^[a-z0-9_\-.:/#?&=%]+$/.test(line) || /^[A-Z0-9_]+$/.test(line)) return false;
	if (/https?:|\.(svelte|ts|js|json|png|jpe?g|css|html|m3u8|mp4|ico)\b|^\/|\\|=>|[{}<>;=]|^\.|^#|^--|\$\{/.test(line)) return false;
	if (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE|WHERE|FROM|PRAGMA|JOIN)\b/.test(line) || CODE.test(line)) return false;
	// One word by itself: only written like a label ("Saved").
	return /\s/.test(line) || /^[A-Z][a-z'’]+[.!?…]*$/.test(line);
}

/** Every way of putting one choice of each part after another (a few dozen at most). */
const together = (parts) => parts.reduce((all, choices) => all.flatMap((start) => choices.map((one) => start + one)).slice(0, 48), ['']);

/** Calls that give back the words they're given: the wording functions, and plural(n, 'title', 'titles'). */
const SAME_WORDS = /^(t|p|say|plain|wording)$/;

/** All a piece of code can say, holes for what's only known when it runs. Those are read by themselves too (`also`). */
function says(code, also) {
	switch (code?.type) {
		case 'Literal':
			return [typeof code.value === 'string' ? code.value : HOLE];
		case 'TemplateLiteral':
			return together(code.quasis.flatMap((words, i) => [[words.value.cooked ?? ''], ...(code.expressions[i] ? [says(code.expressions[i], also)] : [])]));
		case 'ConditionalExpression':
			also.push(code.test);
			return [...says(code.consequent, also), ...says(code.alternate, also)];
		case 'LogicalExpression':
			if (code.operator === '&&') return also.push(code.left), ['', ...says(code.right, also)];
			return [...says(code.left, also), ...says(code.right, also)];
		case 'BinaryExpression':
			if (code.operator === '+') return together([says(code.left, also), says(code.right, also)]);
			break;
		case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression':
			return says(code.expression, also);
		case 'CallExpression': {
			const name = code.callee.name ?? '';
			if (SAME_WORDS.test(name) && code.arguments.length) return says(code.arguments.at(-1), also);
			if (name === 'plural' && code.arguments.length === 3) return [...says(code.arguments[1], also), ...says(code.arguments[2], also)];
		}
	}
	also.push(code);
	return [HOLE];
}

/** Calls whose words are for the computer, or for the player's log. */
const FOR_CODE = /^(notePlayerEvent|noteLoading|diag|appendDebug|fLog|noteWhy|fetch|querySelector(All)?|closest|matches|(add|remove)EventListener|(get|set|remove|toggle|has)Attribute|(get|set|remove)Item|createElement|getElementById|prepare|exec|startsWith|endsWith|includes|indexOf|split|join|replace(All)?|match(All)?|test|log|warn|error_|info|debug|noteMainError|has|contains|setProperty|getPropertyValue|animate|createHash|digest)$/;

/** Everything given to these goes into a problem report, which only the owner reads. */
const REPORTS = /^(sendProblemReport|reportProblem|reportUpdate)$/;

/** What a copy's link said, kept for problem reports: `debug: '…'`, `debugInfo = …`. */
const forReports = (code, part) => part !== 'key' && part !== 'left' && /^(debug|why|debugInfo)$/.test((code.type === 'Property' ? code.key : code.type === 'AssignmentExpression' ? code.left : null)?.name ?? '');

/** Every text to read in a piece of code. */
function readCode(code) {
	if (!code || typeof code !== 'object') return;
	if (Array.isArray(code)) return code.forEach(readCode);
	if (typeof code.type !== 'string') return;
	if (/^(TS(?!As|NonNull|Satisfies)|Import|ExportAll)/.test(code.type)) return;
	if (['Literal', 'TemplateLiteral', 'ConditionalExpression', 'LogicalExpression', 'BinaryExpression'].includes(code.type)) {
		// (What's compared with isn't said: kind === 'Movie'.)
		if (code.type === 'BinaryExpression' && code.operator !== '+') return [code.left, code.right].filter((side) => side.type !== 'Literal').forEach(readCode);
		const also = [];
		for (const line of says(code, also)) if (worded(line)) keep(line);
		return also.filter((one) => one !== code).forEach(readCode);
	}
	if (code.type === 'CallExpression' || code.type === 'NewExpression') {
		const name = code.callee.name ?? code.callee.property?.name ?? '';
		readCode(code.callee);
		// (`log.info(…)`, `console.warn(…)`.)
		if (REPORTS.test(name)) return;
		const own = ['console', 'log'].includes(code.callee.object?.name) || FOR_CODE.test(name);
		return code.arguments.filter((one) => !own || !['Literal', 'TemplateLiteral'].includes(one.type)).forEach(readCode);
	}
	for (const [name, part] of Object.entries(code)) {
		if (['loc', 'start', 'end', 'leadingComments', 'trailingComments', 'metadata', 'typeAnnotation'].includes(name)) continue;
		if ((code.type === 'SwitchCase' && name === 'test') || forReports(code, name)) continue;
		if ((code.type === 'Property' && name === 'key') || (code.type === 'MemberExpression' && name === 'property')) { if (code.computed && part.type !== 'Literal') readCode(part); continue; }
		readCode(part);
	}
}

/** Texts and {…} beside each other are one line on the screen. */
function readTogether(parts, always) {
	const also = [];
	const ways = together(parts.map((part) => (part.type === 'Text' ? [part.data] : says(part.expression, also))));
	const typed = always && parts.some((part) => part.type === 'Text' && /[A-Za-z]/.test(part.data));
	for (const line of ways) if (typed || worded(line)) keep(line);
	also.forEach(readCode);
}

/** translate.ts reads these on every element; a component's own say what they're called there. */
const SHOWN = new Set(['placeholder', 'title', 'aria-label', 'label']);
const NOT_SHOWN = /^(class|style|name|icon|href|src|id|key|type|value|data-.*)$/;

function readAttributes(node) {
	for (const one of node.attributes) {
		const value = Array.isArray(one.value) ? one.value : one.value && one.value !== true ? [one.value] : [];
		if (one.type === 'Attribute' && (SHOWN.has(one.name) || (node.type === 'Component' && !NOT_SHOWN.test(one.name)))) readTogether(value, SHOWN.has(one.name));
		else if (one.type === 'Attribute') value.filter((part) => part.type === 'ExpressionTag' && /^on|value|items|options/.test(one.name)).forEach((part) => readCode(part.expression));
		else if (one.expression && !['ClassDirective', 'StyleDirective'].includes(one.type)) readCode(one.expression);
	}
}

/** What can stand inside a sentence, and what's left alone: both as in translate.ts. */
const INSIDE = /^(a|b|strong|em|i|code|kbd|span|button)$/;
const leftAlone = (node) => ['style', 'script', 'code', 'pre'].includes(node.name) || node.attributes.some((one) => one.name === 'data-no-translate' && (one.value === true || one.value?.[0]?.data === ''));
const onlyText = (nodes) => nodes.every((one) => ['Text', 'ExpressionTag', 'Comment'].includes(one.type));

/** A sentence with bold words or a link in it is one line: "Press <Home> on the remote and open <Downloader>." */
function readSentence(all) {
	const nodes = all.filter((one) => one.type !== 'RegularElement' || one.fragment.nodes.length);
	const inside = nodes.filter((one) => one.type === 'RegularElement');
	if (!inside.length || !onlyText(nodes.filter((one) => !inside.includes(one))) || !inside.every((one) => INSIDE.test(one.name) && onlyText(one.fragment.nodes))) return false;
	const also = [];
	const ways = (parts) => together(parts.filter((part) => part.type !== 'Comment').map((part) => {
		if (part.type === 'Text') return [part.data];
		if (part.type === 'ExpressionTag') return says(part.expression, also);
		return leftAlone(part) ? ['<>'] : ways(part.fragment.nodes).map((words) => `<${words}>`);
	}));
	const lines = ways(nodes);
	if (!lines.some((line) => /[A-Za-z]/.test(line.replace(/<[^>]*>/g, '')))) return false;
	lines.forEach(keep);
	also.forEach(readCode);
	inside.filter((one) => !leftAlone(one)).forEach(readAttributes);
	return true;
}

function readMarkup(node) {
	if (!node || typeof node !== 'object') return;
	if (node.type === 'Fragment') {
		if (readSentence(node.nodes)) return;
		let run = [];
		for (const one of [...node.nodes, null]) {
			if (one?.type === 'Text' || one?.type === 'ExpressionTag') { run.push(one); continue; }
			if (run.length) readTogether(run, true);
			run = [];
			if (one && one.type !== 'Comment') readMarkup(one);
		}
		return;
	}
	if (node.attributes) {
		if (leftAlone(node)) return;
		readAttributes(node);
	}
	if (['HtmlTag', 'RenderTag', 'EachBlock', 'KeyBlock', 'AwaitBlock'].includes(node.type)) readCode(node.expression);
	if (node.type === 'ConstTag') readCode(node.declaration);
	for (const part of ['fragment', 'consequent', 'alternate', 'body', 'pending', 'then', 'catch', 'fallback']) if (node[part]?.type === 'Fragment') readMarkup(node[part]);
}

for (file of files) {
	const code = readFileSync(file, 'utf8');
	const page = parse(file.endsWith('.svelte') ? code : `<script>${stripTypeScriptTypes(code, { mode: 'transform' }).replaceAll('</script', '<\\/script')}</script>`, { modern: true });
	readMarkup(page.fragment);
	for (const script of [page.instance, page.module]) if (script) readCode(script.content.body);
}
// Said outside the pages, by a list of its own (the phone's offline page: src/lib/i18n/offlineLines.ts, translate-test.mjs).
file = join(root, 'electron', 'words.cjs');
if (existsSync(file)) createRequire(import.meta.url)(file).LINES.forEach(keep);
// Why the friends server refused something, which the page that asked shows: bad(403, 'Not a friend').
file = join(root, 'cloud', 'src', 'worker.js');
if (existsSync(file)) for (const [, , said] of readFileSync(file, 'utf8').matchAll(/\bbad\(\d+, (['"])((?:(?!\1)[^\\]|\\.)*)\1\)/g)) keep(said.replaceAll('\\', ''));
writeFileSync(out, JSON.stringify(Object.fromEntries([...lines].sort((a, b) => a[0].localeCompare(b[0])).map(([line, where]) => [line, [...where]])), null, 1));
console.log('files', files.length, 'lines', lines.size);
