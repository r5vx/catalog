// The Roku app's own words (every string in roku/*.brs and *.xml, and the labels the computer
// sends it from src/routes/api/roku/), written to src/lib/i18n/rokuLines.ts so /api/roku/words
// sends the Roku only those lines in the profile's language. Run after changing the Roku's text.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const lines = new Set();
const add = (s) => {
	s = s.replace(/\s+/g, ' ').trim().replace(/[:(]$/, '').trim();
	if (s.length > 1 && /[a-z]/.test(s) && /^[A-Z0-9"(+✓]|^(as timed|s later|s earlier)$/.test(s) && !/^[a-z]+[A-Z]|https?:|\.png|\.jpg|^[A-Z][a-zA-Z]+(Screen|Task|Scene|Node|Dialog|Font)$/.test(s)) lines.add(s);
};
/*
 * What it says: a layout's texts, whatever goes through loc(), and every sentence. Never the name of a node: the Roku apps
 * out there ask for createChild(loc("Group")) in their menu (NavMenu.brs, until 2026-12-23), so sending a word for "Group"
 * stopped the app in every language but English.
 */
for (const dir of ['roku/components', 'roku/source']) {
	for (const f of readdirSync(dir)) {
		const text = /\.(brs|xml)$/.test(f) ? readFileSync(`${dir}/${f}`, 'utf8') : '';
		if (f.endsWith('.xml')) for (const m of text.matchAll(/\b(?:text|title)="([^"]*)"/g)) add(m[1]);
		else
			for (const line of text.split('\n')) {
				if (/^\s*'/.test(line)) continue;
				for (const m of line.matchAll(/(create(?:Child|Object)\(|lookFont\()?(loc\()?"([^"]*)"/gi)) if (!m[1] && (m[2] || / [a-z]/.test(m[3].trim()))) add(m[3]);
			}
	}
}
const api = 'src/routes/api/roku';
for (const d of readdirSync(api)) {
	let src = '';
	try { src = readFileSync(`${api}/${d}/+server.ts`, 'utf8'); } catch { continue; }
	for (const m of src.matchAll(/(?:label|title|name|message|text|what|kind|error):\s*'([^']+)'/g)) add(m[1]);
	// (Why something can't play: api/roku/play. Some lines choose between two.)
	for (const line of src.split('\n')) if (line.includes('cantPlay(')) for (const m of line.matchAll(/"([^"]+\.)"|'([^']+\.)'/g)) add(m[1] ?? m[2]);
}
const list = [...lines].sort();
writeFileSync('src/lib/i18n/rokuLines.ts', `/* The Roku app's own lines (made by scripts/dev/roku-lines.mjs): /api/roku/words sends it these in the profile's language. */\nexport default ${JSON.stringify(list, null, '\t')} as string[];\n`);
console.log(list.length);
