import assert from 'node:assert/strict';
import { directMedia } from '../../src/lib/server/directMedia.ts';

const request = (range) => new Request('http://localhost/', { headers: { Range: range } });
for (const url of ['https://127.0.0.1/', 'https://169.254.169.254/', 'https://[::1]/', 'http://archive.org/']) {
	assert.equal((await directMedia(url, request('bytes=0-63'))).status, 502);
}
assert.equal((await directMedia('https://archive.org/', request('bytes=0-1,3-4'))).status, 416);
console.log('Direct media: non-public addresses, non-HTTPS requests and multiple ranges refused.');

if (process.argv.includes('--archive')) {
	const result = await directMedia('https://archive.org/download/suddenly/suddenly.mp4', request('bytes=0-4095'));
	assert.equal(result.status, 206);
	assert.match(result.headers.get('content-range'), /^bytes 0-4095\/\d+$/);
	assert.match(result.headers.get('content-type'), /^video\/mp4/);
	assert.equal((await result.arrayBuffer()).byteLength, 4096);
	console.log('Direct media: Internet Archive redirect returned 206 video/mp4, bytes 0-4095 (4096 bytes).');
}
