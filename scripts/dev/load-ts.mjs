/** One of the app's own server files, on its own: everything it imports is given in `mocks` (stand-ins, or other files loaded for real). */
import { readFileSync } from 'node:fs';
import ts from 'typescript';

export function loadTs(file, mocks = {}) {
	const { outputText } = ts.transpileModule(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
	});
	const { exports } = { exports: {} };
	const load = (id) => {
		if (id in mocks) return mocks[id];
		if (id === '@sveltejs/kit') return {
			json: Response.json.bind(Response),
			error: (status, message) => { throw Object.assign(new Error(message), { status }); },
			redirect: (status, location) => { throw Object.assign(new Error('elsewhere'), { status, location }); }
		};
		throw new Error(`Missing test dependency: ${id}`);
	};
	new Function('exports', 'require', outputText)(exports, load);
	return exports;
}
