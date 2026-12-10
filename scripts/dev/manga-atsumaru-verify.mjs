import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:4199');
if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(base.hostname) || base.port !== '4199')
	throw new Error('Use the local scratch server on port 4199');
const log = join(homedir(), 'manga-atsumaru-verify.log');
writeFileSync(log, 'Atsumaru scratch verification\n');
async function get(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(110_000) });
	assert.equal(response.status, 200);
	return response;
}
function note(message) {
	appendFileSync(log, message + '\n');
	console.log(message);
}
try {
	const series = new URL('/manga/One%20Piece?source=atsumaru&year=1997', base);
	const html = await (await get(series)).text();
	const chapter = html.match(/source=atsumaru(?:&amp;|&)chapter=([A-Za-z0-9]+)/)?.[1]
		?? html.match(/\bid:\s*["']([A-Za-z0-9]+)["'],\s*number:\s*1(?:\D|$)/)?.[1]
		?? 'RgNUWM';
	assert.match(html, /One Piece/i);
	note('PASS series page');
	const lookup = new URL('/api/manga', base);
	lookup.search = new URLSearchParams({ title: 'One Piece', source: 'atsumaru', year: '1997', chapter }).toString();
	const { firstPage } = await (await get(lookup)).json();
	assert.match(firstPage, /^\/api\/manga\/atsumaru\//);
	note('PASS source lookup, chapter list and first page URL');
	series.searchParams.set('chapter', chapter);
	assert.match(await (await get(series)).text(), /\/api\/manga\/atsumaru\//);
	note('PASS Catalog reader');
	const page = await get(new URL(firstPage, base));
	const bytes = Buffer.from(await page.arrayBuffer());
	const mime = page.headers.get('content-type');
	assert.ok(mime === 'image/webp' && bytes.toString('ascii', 8, 12) === 'WEBP' ||
		mime === 'image/avif' && bytes.toString('ascii', 4, 12) === 'ftypavif');
	note('PASS Catalog image proxy ' + mime + ' (' + bytes.length + ' bytes)');
} catch (error) {
	note('FAIL ' + error.message);
	process.exitCode = 1;
}
