import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function loadTs(file) {
	const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
	});
	const { exports } = { exports: {} };
	new Function('exports', 'require', outputText)(exports, (id) => {
		throw new Error(`Unexpected import: ${id}`);
	});
	return exports;
}

const look = loadTs(new URL('../../src/lib/look.ts', import.meta.url));
const font = { id: 'abcdef123456', label: 'My Serif', file: 'abcdef123456.woff2' };

test('custom fonts are validated, applied, and previewable', () => {
	const parsed = look.readLook(
		JSON.stringify({
			heading: 'custom:abcdef123456',
			body: 'custom:abcdef123456',
			customFonts: [
				font,
				{ id: 'not-an-id', label: 'Bad', file: 'x.ttf' },
				{ id: 'aaaaaaaaaaaa', label: 'Bad path', file: '../x.ttf' },
				{ id: 'bbbbbbbbbbbb', label: 'Bad ext', file: 'bbbbbbbbbbbb.exe' }
			]
		})
	);
	assert.equal(parsed.heading, 'custom:abcdef123456');
	assert.deepEqual(parsed.customFonts, [font]);
	assert.match(look.lookCss(parsed), /--display: 'CatalogFontabcdef123456'/);
	assert.match(look.lookFontFaces(parsed), /\/fonts\/abcdef123456\.woff2/);
	assert.equal((look.lookFontFaces(parsed).match(/@font-face/g) ?? []).length, 1);

	const previewOnly = look.readLook(
		JSON.stringify({ heading: '', body: '', customFonts: [font, { ...font, id: 'cccccccccccc', label: 'Unused', file: 'cccccccccccc.ttf' }] })
	);
	assert.equal((look.lookFontFaces(previewOnly).match(/@font-face/g) ?? []).length, 2);
});

test('a missing custom font falls back and is never shared with a friend', () => {
	const parsed = look.readLook(JSON.stringify({ heading: 'custom:abcdef123456', body: 'custom:ffffffffffff', customFonts: [font] }));
	assert.equal(parsed.body, '');
	const shared = look.shareLook(parsed);
	assert.equal(shared.heading, '');
	assert.deepEqual(shared.customFonts, []);
	assert.doesNotMatch(look.lookCss(shared), /CatalogFont|fonts\/abcdef123456/);
	assert.equal(look.lookFontFaces(shared), '');
});
