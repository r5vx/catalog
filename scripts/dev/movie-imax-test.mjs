import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve(id, ctx, next) {
	try {
		return next(id, ctx);
	} catch (error) {
		if (error.code !== 'ERR_MODULE_NOT_FOUND' || !id.startsWith('.')) throw error;
		return next(id + '.ts', ctx);
	}
}});
const { hasImaxLabel, isFourK, pickFile } = await import('../../src/lib/watch.ts');
const { resolveCopies } = await import('../../src/lib/sourceFallback.ts');
const copy = (name, quality, source) => ({ name, quality, source, size: '4 GB' });
const imax = copy('Film.IMAX.1080p.BluRay.H264', '1080p');
const plain = copy('Film.2160p.BluRay.H264', '2160p');
const hd = copy('Film.1080p.BluRay.H264', '1080p');
const named = { ...imax, source: 'Another provider' };
assert.equal(hasImaxLabel(imax.name), true);
assert.equal(hasImaxLabel('Film.imax.720p'), true);
assert.equal(hasImaxLabel('Climax.1080p'), false);
assert.equal(hasImaxLabel(plain.name), false);
console.log('PASS source badge recognizes IMAX labels independently of ranking eligibility');
const pick = (files, quality = '1080p', eligible = () => true) => pickFile(files, quality, '', eligible, true);
assert.equal(pick([plain, imax]), imax);
assert.equal(pick([plain, named]), named);
assert.equal(pick([plain, imax], '2160p'), plain);
assert.equal(pick([plain, imax], '1080p', (f) => !isFourK(f)), imax);
assert.equal(pick([plain, imax], '1080p', (f) => f !== imax), plain);
assert.equal(pickFile([plain, imax], '1080p'), plain);
assert.equal(pick([plain, copy('Film.IMAX.1080p.HDTS', '1080p')]), plain);
assert.equal(pick([plain, copy('Film.IMAX.720p.BluRay', '720p')]), plain);
assert.equal(pick([plain, hd, { ...imax, hevc: true }]), plain);
const got = await resolveCopies(imax, [plain], {
	ask: async (file) => ({ url: file === plain ? 'working' : '' }),
	key: (file) => file.name, current: () => true, grace: 50, limit: 100, burnedWait: 0
});
assert.equal(got.file, plain);
assert.equal(got.url, 'working');
console.log('PASS movie defaults prefer playable Full HD IMAX; quality requests, episodes, and failed-copy fallback stay intact');
