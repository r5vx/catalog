// Offline checks for the two source playlist/piece transformations (sourceTransforms.ts).
// Run: node scripts/dev/source-transforms-test.mjs
import assert from 'node:assert/strict';
import { decodeFlixcloudPlaylist, hydrahdPhotoBytes, inheritPlaylistToken, stripFlixcloudSegment, stripHydrahdPhoto } from '../../src/lib/server/sourceTransforms.ts';

const FLIX = [157, 42, 241, 71, 179, 142, 92, 112, 166, 25, 228, 59, 216, 98, 15, 197];
const ts = Buffer.alloc(600);
for (let packet = 0; packet < 3; packet++) {
	for (let i = 0; i < 188; i++) ts[packet * 188 + i] = i === 0 ? 0x47 : 1;
}
const xor = (bytes, key) => Buffer.from(bytes.map((b, i) => b ^ key[i % key.length]));
const isTs = bytes => {
	for (let i = 0; i + 376 < Math.min(bytes.length, 400); i++) {
		if (bytes[i] === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47) return true;
	}
	return false;
};

// HydraHD: the number of picture bytes comes from the URL, and the picture is a real JPEG.
const ck = '00000000000000000000000000000000';
const hydraUrl = `https://midnightcoffeeclub.space/staticp/${ck}/00000000000000000000000000000000/abcdefghijklmnopqrstuv-00000200.jpg?token=t`;
assert.equal(hydrahdPhotoBytes(hydraUrl), 0x200);
const hydraPiece = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(0x200 - 4), ts]);
assert.ok(isTs(stripHydrahdPhoto(hydraPiece, hydraUrl)), 'HydraHD picture prefix is cut off');
assert.equal(stripHydrahdPhoto(hydraPiece, hydraUrl).length, ts.length);
assert.equal(stripHydrahdPhoto(Buffer.from('not a picture'), hydraUrl).toString(), 'not a picture');

// HydraHD: the master's token is copied to same-origin addresses that dropped it.
const master = new URL('https://midnightcoffeeclub.space/plp/abc/def?token=T');
assert.equal(inheritPlaylistToken(new URL('https://midnightcoffeeclub.space/staticp/x/a.jpg'), master).href, 'https://midnightcoffeeclub.space/staticp/x/a.jpg?token=T');
assert.equal(inheritPlaylistToken(new URL('https://other.example/a.jpg'), master).href, 'https://other.example/a.jpg');

// FlixCloud: base64 text XOR-ed with window.__pk (a 32-byte key).
const key = Buffer.from(FLIX);
const keyB64 = key.toString('base64');
const playlist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:5,\nhttps://fernbucket.cc/seg-0.webp\n';
assert.equal(decodeFlixcloudPlaylist(xor(Buffer.from(playlist), key).toString('base64'), keyB64), playlist);
assert.equal(decodeFlixcloudPlaylist('not base64', keyB64), null);

// FlixCloud: WebP and PNG wrappers; payload with TS sync is plain, otherwise XOR-ed.
const riff = Buffer.from('RIFF\0\0\0\0WEBP');
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
for (const [name, header, body] of [
	['webp plain', riff, ts],
	['webp xor', riff, xor(ts, FLIX)],
	['png plain', png, ts],
	['png xor', png, xor(ts, FLIX)],
	['no header (AES ciphertext)', null, Buffer.from('aa'.repeat(300), 'hex')]
]) {
	const input = header ? Buffer.concat([header, body]) : body;
	const output = stripFlixcloudSegment(input, 'https://fernbucket.cc/x/seg-0.webp');
	if (name === 'no header (AES ciphertext)') assert.deepEqual(Buffer.from(output), input);
	else assert.ok(isTs(output), name);
}

console.log('source transforms: all passed');
