import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const [origin = 'http://127.0.0.1:4199', mode = 'timing', only] = process.argv.slice(2);
const endpoint = (path, params) => new URL(path + '?' + new URLSearchParams({ cat: 'comics', ...params }), origin);

async function timing() {
	for (const cat of ['comics', 'movies', 'comics', 'movies', 'comics']) {
		const start = performance.now();
		const reply = await fetch(endpoint('/browse', { cat }));
		assert.ok(reply.ok);
		const decoder = new TextDecoder();
		let markup = '';
		let shell;
		let grid;
		for await (const chunk of reply.body) {
			const now = performance.now() - start;
			shell ??= now;
			markup += decoder.decode(chunk, { stream: true });
			const hasGrid = cat === 'comics' ? /manga:\d+|cover:"https?:/.test(markup) : /tmdb:movie:/.test(markup);
			if (grid === undefined && hasGrid) grid = now;
		}
		console.log(`${cat}\tshell=${shell?.toFixed(0)}ms\tfirst-grid-data=${grid?.toFixed(0) ?? 'missing'}ms\tcomplete=${(performance.now() - start).toFixed(0)}ms`);
		if (cat === 'comics' && grid === undefined) process.exitCode = 1;
	}
}

async function matrix() {
	const genres = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
	const ci = (term) => new RegExp(term, 'i');
	let last = 0;
	const get = async (params, path = '/api/browse') => {
		await delay(Math.max(0, 2150 - (performance.now() - last)));
		last = performance.now();
		const response = await fetch(endpoint(path, params), { signal: AbortSignal.timeout(25_000) });
		assert.ok(response.ok, 'HTTP ' + response.status);
		return response.json();
	};
	const cases = [
		['Clear / all defaults', {}],
		...['popular', 'trending', 'latest', 'title', 'rating'].map(sort => ['Sort ' + sort, { sort }]),
		...genres.map(genre => ['Genre ' + genre, { genre }]),
		...['JP', 'KR', 'CN', 'webtoon'].map(kind => ['Type ' + kind, { kind }, rows => {
			const label = { JP: 'Manga', KR: 'Manhwa', CN: 'Manhua' }[kind];
			if (label) assert.ok(rows.every(row => row.kind === label), 'unexpected type');
		}]),
		...['RELEASING', 'FINISHED', 'HIATUS', 'CANCELLED', 'NOT_YET_RELEASED'].map(status => ['Status ' + status, { status }]),
		['Combined', { kind: 'KR', genre: 'Action', status: 'RELEASING', year: '2024', sort: 'rating' }, rows => {
			assert.ok(rows.every(row => row.year === 2024 && row.kind === 'Manhwa'));
		}],
		['Search + filter', { q: 'Blue Lock', kind: 'JP', year: '2018' }, rows => {
			assert.ok(rows.some(row => ci('Blue Lock').test(row.title) && row.year === 2018));
		}],
		['Search relevancy', { q: 'One Piece' }, rows => assert.match(rows[0].title, ci('One Piece'))],
		['True empty', { q: 'Blue Lock', year: '1900', kind: 'KR' }, rows => assert.equal(rows.length, 0)],
		...Array.from({ length: new Date().getUTCFullYear() - 1899 }, (_, i) => {
			const year = new Date().getUTCFullYear() - i;
			return ['Year ' + year, { year }, rows => assert.ok(rows.every(row => row.year === year))];
		})
	];
	let first;
	console.log('Option\tCount\tResult');
	for (const [label, params, validate] of cases) {
		if (only && only !== label) continue;
		let count = '—';
		try {
			const { page, results, next } = await get(params);
			count = results.length;
			assert.equal(page, 1);
			assert.equal(typeof next, 'boolean');
			assert.equal(new Set(results.map(row => row.key)).size, count);
			assert.ok(results.every(row => row.href.startsWith('/manga/') && row.title.trim()));
			if (!label.startsWith('Year ') && label !== 'True empty') assert.ok(count, 'expected live titles');
			if (!count) assert.equal(next, false);
			validate?.(results);
			if (label === 'Clear / all defaults') first = results;
			if (params.sort === 'rating') assert.ok(results.every((row, i) => !i || (results[i - 1].externalRating ?? 0) >= (row.externalRating ?? 0)));
			if (params.sort === 'latest') assert.ok(results.every((row, i) => row.year && (!i || results[i - 1].year >= row.year)));
			console.log(`${label}\t${count}\tPASS`);
		} catch (error) {
			console.log(`${label}\t${count}\tFAIL ${error.message}`);
			process.exitCode = 1;
		}
	}
	for (const [label, test] of [
		['Pagination', async () => {
			first ??= (await get({})).results;
			const { results, page } = await get({ page: 2 });
			assert.equal(page, 2);
			assert.ok(results.length && !results.some(row => first.some(entry => entry.key === row.key)));
			return results.length;
		}],
		['Random (filtered)', async () => {
			const { pick } = await get({ kind: 'comics', type: 'KR', q: 'Solo Leveling' }, '/api/browse/random');
			assert.ok(pick?.href?.startsWith('/manga/') && pick.kind === 'Manhwa');
			return 1;
		}]
	]) {
		if (only && only !== label) continue;
		try { console.log(`${label}\t${await test()}\tPASS`); }
		catch (error) { console.log(`${label}\t—\tFAIL ${error.message}`); process.exitCode = 1; }
	}
}

if (mode === 'timing') await timing();
else if (mode === 'matrix') await matrix();
else throw new Error('Use timing or matrix');
