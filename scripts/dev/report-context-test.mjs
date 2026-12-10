import assert from 'node:assert/strict';
import { reportContext, reportMedia } from '../../src/lib/server/reportContext.ts';

const request = (params) => reportMedia(new URL(`http://localhost/api/watch/resolve?${params}`));
const show = request('title=Demon+Slayer&year=2019&resume_s=2&resume_e=1&key=not-a-report-field');
const movie = request('title=Shrek&year=2001');
assert.deepEqual(show, { title: 'Demon Slayer', year: '2019', season: 2, episode: 1 });
assert.deepEqual(movie, { title: 'Shrek', year: '2001', season: undefined, episode: undefined });
assert.equal(request('season=0&resume_s=1').season, 0);
assert.equal(request('episode=no').episode, undefined);

await Promise.all([show, movie].map((media) => {
	const context = { ...media, screen: 'browser', page: '/api/watch/resolve' };
	return reportContext.run(context, async () => {
		await new Promise((done) => setImmediate(done));
		assert.deepEqual(reportContext.getStore(), context);
	});
}));
assert.equal(reportContext.getStore(), undefined);
console.log('PASS automatic reports preserve media context across concurrent requests without copying other query fields');
