/**
 * Slips that got into Catalog before and that nothing else notices, looked for in all of its code:
 *
 *   node scripts/dev/known-slips-test.mjs
 *
 * - A space Svelte drops: `{name}{#if late} · late{/if}` shows as "Ann· late". It needs `{late ? ' · late' : ''}`,
 *   or `&nbsp;` as the block's first character.
 * - A test's leftover (TEMP-TEST), which once turned the line after it into a comment.
 * - Control characters, which a backslash lost in a shell edit leaves behind ("\b" in a rule).
 * - Emoji and typed signs in the interface ("✓ Seen it", "Next →", "&times;"), where Icon.svelte draws one.
 * - The browser's own dropdown (<select>), where SelectMenu.svelte is Catalog's.
 * - A button that only shows under the mouse, on a phone: unseen there, but a tap on it still counted.
 * - The app naming the tools it was made with.
 * - A comment right above another one: something was put between it and the code it's about (24 of them, 2026-12-23).
 *   One about a whole file has an empty line after it.
 * - A look back in a pattern, (?<=…) or (?<!…), in the browser's code: an iPhone older than iOS 16.4 can't read the
 *   whole file it's in.
 * - A kind of kept answer that storage.ts tidies or protects under a name nothing writes any more: its number went up
 *   where it's written and stayed here (available9 → 12 in 4.17: they piled up again, unseen).
 * - A form sent to a name its page doesn't know ("?/saveStart"): the choice in the menu does nothing, and nobody hears.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const found = [];
const lineOf = (text, at) => text.slice(0, at).split('\n').length;

function* files(folder) {
	for (const entry of readdirSync(join(repo, folder), { withFileTypes: true })) {
		const path = `${folder}/${entry.name}`;
		if (entry.isDirectory()) {
			if (!/node_modules|\/build$|\/\./.test(path)) yield* files(path);
		} else yield path;
	}
}

/** What stands on one line with the words beside it. */
const INLINE = new Set(['a', 'b', 'strong', 'em', 'i', 'span', 'small', 'code', 'kbd', 'sub', 'sup', 'time', 'mark']);
const besideWords = (node, edge) =>
	node && ((node.type === 'Text' && edge.test(node.data)) || node.type === 'ExpressionTag' || (node.type === 'RegularElement' && INLINE.has(node.name)));

/** Blocks whose space at the start or the end was meant to be seen. */
function lostSpaces(path, source) {
	const visit = (nodes) => {
		nodes.forEach((node, i) => {
			const inside = node.type === 'IfBlock' ? [node.consequent, node.alternate] : node.type === 'EachBlock' ? [node.body] : [];
			for (const part of inside) {
				const [first, last] = [part?.nodes[0], part?.nodes.at(-1)];
				const before = first?.type === 'Text' && /^ +(\S|$)/.test(first.data) && (first !== last || /\S/.test(first.data)) && besideWords(nodes[i - 1], /\S$/);
				const after = last?.type === 'Text' && /\S +$/.test(last.data) && besideWords(nodes[i + 1], /^\S/);
				// (A component's own gap is its styling's business: the dot beside "Home" on a TV.)
				if ((before && part.nodes[1]?.type !== 'Component') || after) {
					found.push(`${path}:${lineOf(source, node.start)}  a space that won't show: ${source.slice(Math.max(0, node.start - 20), node.start + 50).replace(/\s+/g, ' ')}`);
				}
			}
			for (const key of ['fragment', 'consequent', 'alternate', 'body', 'fallback', 'pending', 'then', 'catch']) if (node[key]?.nodes) visit(node[key].nodes);
		});
	};
	visit(parse(source, { modern: true, filename: path }).fragment.nodes);
}

/** Not "Settings → Online", a key on the keyboard (<kbd>), or a number of times ("2×"). */
const SIGNS = /(?![©®™])\p{Extended_Pictographic}|[✓✕★☆♡▲▼◀◁▷►←↑↓⌫‹›]|(?<![\p{L}}>] )→|→(?! ?(?:[\p{L}{]|<\w))|&(check|times|larr|rarr|uarr|darr|starf?);/gu;

/** Classes that can be pressed, seen only once hovered, and not thought of for a screen that can't hover. */
function unseenOnTouch(path, source) {
	const css = source.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1].replace(/\/\*[\s\S]*?\*\//g, '');
	if (!css) return;
	const forTouch = [...css.matchAll(/@media \(hover: none\)[^{]*\{((?:[^{}]*\{[^}]*\})*)/g)].map((match) => match[1]).join(' ');
	for (const [, selector, rules] of css.matchAll(/([^{};]+)\{([^{}]*opacity: 0;[^{}]*)\}/g)) {
		const name = selector.match(/\.[\w-]+(?=[^.]*$)/)?.[0];
		if (!name || /:hover|::/.test(selector) || /pointer-events: none/.test(rules) || forTouch.includes(name)) continue;
		const shows = [...css.matchAll(/([^{};]+)\{([^{}]*opacity: (1|0?\.\d+)[^{}]*)\}/g)].some(([, on]) => /:hover/.test(on) && on.includes(name));
		if (shows) found.push(`${path}:${lineOf(source, source.indexOf(selector.trim() + ' {'))}  ${name} only shows under the mouse: a phone needs @media (hover: none)`);
	}
}

const CODE = /\.(ts|js|mjs|cjs|svelte|css|html|brs|xml|java|swift|bs)$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
let looked = 0;
for (const folder of ['src', 'electron', 'cloud/src', 'roku', 'scripts', 'android/src', 'ios']) {
	for (const path of files(folder)) {
		if (!CODE.test(path) || path === relative(repo, fileURLToPath(import.meta.url)).replaceAll('\\', '/')) continue;
		const source = readFileSync(join(repo, path), 'utf8');
		looked++;
		const say = (what, at) => at >= 0 && found.push(`${path}:${lineOf(source, at)}  ${what}`);
		say('a test left this behind', source.indexOf('TEMP-TEST'));
		say('a control character', source.search(CONTROL));
		if (path.startsWith('scripts/')) continue;
		say('the app never names it', source.search(/\bcl[a]ude (code|ai|wrote|made)|anthr[o]pic/i));
		if (!path.startsWith('cloud/')) say("a comment that lost the code it's about", source.search(/\/\*\*(?:(?!\*\/)[\s\S])*?\*\/\r?\n[ \t]*\/\*\*/));
		if (path.startsWith('src/') && !/\/server\/|\+server\.|\.server\./.test(path)) say("an older iPhone can't read a file with this pattern", source.search(/\(\?<[=!]/));
		if (!path.endsWith('.svelte')) continue;
		lostSpaces(path, source);
		unseenOnTouch(path, source);
		// (Comments may have them.)
		const shown = source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<!:)\/\/.*|<kbd>.*?<\/kbd>/g, (hidden) => hidden.replace(/[^\n]/g, ' '));
		const spelled = shown.replace(/&#(\d+);/g, (code, number) => String.fromCodePoint(Number(number)).padEnd(code.length));
		for (const { index, 0: sign } of spelled.matchAll(SIGNS)) say(`a typed ${sign}: use Icon.svelte`, index);
		say("the browser's own dropdown: use SelectMenu.svelte", shown.search(/<select[\s>]/));
	}
}

const storage = 'src/lib/server/storage.ts';
const others = [...files('src/lib'), ...files('src/routes')].filter((path) => path.endsWith('.ts') && path !== storage).map((path) => readFileSync(join(repo, path), 'utf8')).join('\n');
const [, lists] = readFileSync(join(repo, storage), 'utf8').match(/const NOT_LOOKUPS = ([\s\S]*?)const OLDEST_DAYS/);
const kinds = [...lists.replace(/\/\*[\s\S]*?\*\/|\/\/.*|`[^`]*`/g, '').matchAll(/'([a-z][\w-]*)'|\b([a-z]\w*):/g)].map((match) => match[1] ?? match[2]);
if (kinds.length < 40) found.push(`${storage}  its lists of kept kinds weren't found`);
for (const kind of kinds) if (!others.includes(kind)) found.push(`${storage}  "${kind}": nothing keeps answers under that name any more`);

/** The page whose forms a "?/name" in this file goes to, and the names it knows. */
const actions = new Map();
for (const path of files('src/routes')) {
	if (!path.endsWith('/+page.server.ts')) continue;
	const [, list] = readFileSync(join(repo, path), 'utf8').match(/^export const actions\b[^{]*\{([\s\S]*)/m) ?? [];
	if (list) actions.set(path.slice('src/routes'.length, -'/+page.server.ts'.length) || '/', new Set([...list.matchAll(/^\t(?:async )?(\w+)(?=[:(,]|$)/gm)].map((match) => match[1])));
}
for (const path of [...files('src/lib'), ...files('src/routes')]) {
	if (!path.endsWith('.svelte')) continue;
	const source = readFileSync(join(repo, path), 'utf8');
	for (const { index, 1: page, 2: name } of source.matchAll(/['"`]((?:\/[\w[\]-]+)*)\?\/(\w+)['"`]/g)) {
		// (A part of a page, in its folder or one below, sends to the page it's on.)
		let at = page || path.slice('src/routes'.length).replace(/\/[^/]*$/, '');
		while (!page && at && !actions.has(at)) at = at.slice(0, at.lastIndexOf('/'));
		if ((page || path.startsWith('src/routes')) && !actions.get(at || '/')?.has(name)) found.push(`${path}:${lineOf(source, index)}  "?/${name}": ${at || '/'} doesn't know it`);
	}
}

console.log(found.length ? found.join('\n') : `None of the known slips in ${looked} files.`);
process.exit(found.length ? 1 : 0);
