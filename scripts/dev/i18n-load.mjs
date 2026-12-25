/**
 * The app's own translate.ts, outside the browser, for i18n-missing.mjs and translate-test.mjs. Also by hand:
 *
 *   node scripts/dev/i18n-load.mjs "3 days ago" de,ja        what those languages make of a line
 *   node scripts/dev/i18n-load.mjs --file lines.txt de        the same for a file of lines
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codes } from './i18n-add.mjs';

const translator = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'src', 'lib', 'i18n', 'translate.ts');
registerHooks({
	resolve: (specifier, context, next) => next(/^\.\/languages$/.test(specifier) ? './languages.ts' : specifier, context),
	load: (url, context, next) => {
		if (!url.endsWith('/i18n/translate.ts')) return next(url, context);
		// (Vite finds the dictionaries in the app; here they're listed by hand.)
		const source = readFileSync(fileURLToPath(url), 'utf8').replace(/import\.meta\.glob<.*>\('\.\/words\/\*\.ts'\)/, `{${codes.map((code) => `'./words/${code}.ts': () => import('./words/${code}.ts')`).join(', ')}}`);
		const more = `
			export async function speak(code) { useLanguage(languageByCode(code), await dictionaryFor(code), true); }
			export { inLanguage };`;
		return { format: 'module-typescript', shortCircuit: true, source: source + more };
	}
});
export const { speak, translateLine, inLanguage, linesIn, dictionaryFor } = await import(pathToFileURL(translator).href);
export { codes };

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
	const file = process.argv[2] === '--file';
	const lines = file ? readFileSync(process.argv[3], 'utf8').split(/\r?\n/).filter(Boolean) : [process.argv[2]];
	const asked = (process.argv[file ? 4 : 3] ?? '').split(',').filter(Boolean);
	const said = new Map(lines.map((line) => [line, []]));
	for (const code of asked.length ? asked : codes) {
		await speak(code);
		for (const line of lines) said.get(line).push(`${code}: ${inLanguage(line) ?? '—'}`);
	}
	for (const [line, all] of said) console.log(`${line}\n${all.map((one) => `   ${one}`).join('\n')}`);
}
