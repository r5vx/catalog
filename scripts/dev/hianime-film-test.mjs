/**
 * Memories (1995), an anime film told in three parts: HiAnime lists each part as its own copy
 * (Japanese audio and English dub). The dub's captions must be real dub captions:
 *   - HiAnime's dub player often hands back the sub's own file (here part 1 is byte-identical
 *     to the sub's; parts 2-3 have no track at all): that is NOT marked as a dub caption and
 *     does not turn on by itself.
 *   - The revised translation made for the 2021 dub lives in a multi-file AnimeTosho release
 *     (Sav1or): each part's own file is offered first and on by default, for sub and dub.
 *   - A dub with captions of its own (a distinct, full track: Attack on Titan) still marks and
 *     turns on its HiAnime track.
 * Nothing goes out: AniList, TMDB, HiAnime, the VTTs and AnimeTosho are answered here
 * (offline-run.mjs). After a build:
 *   node scripts/dev/hianime-film-test.mjs <library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { offlineRun } from './offline-run.mjs';

const [library, work] = process.argv.slice(2);
if (!library || !work) throw new Error('A library copy and a scratch folder, please');
if (/AppData[\\/]Roaming[\\/]Catalog/i.test(library)) throw new Error('A library copy, please, never the real one');
mkdirSync(work, { recursive: true });
const own = join(work, 'library.db');
copyFileSync(library, own);

const first = join(work, 'hianime-stub.mjs');
writeFileSync(first, `const real = globalThis.fetch;
const KEY = Buffer.from('otaku-embed-v1');
function blob(ep, kind, mal) {
	const subs = mal === 16498 ? [{ lang: 'en', label: 'English', default: true, src: 'https://hls.dramahot.top/vtt/' + mal + '/' + ep + '/' + kind + '.vtt' }]
		: Number(ep) === 1 ? [{ lang: 'en', label: 'English', default: true, src: 'https://hls.dramahot.top/vtt/1462/1/' + kind + '.vtt' }] : [];
	const setup = { src: 'https://hls.dramahot.top/x/' + ep + '/' + kind + '/master.m3u8', subtitles: subs };
	const bytes = Buffer.from(JSON.stringify(setup));
	for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY[i % KEY.length];
	return '<html><body><script>window.__P="' + bytes.toString('base64') + '";</script></body></html>';
}
function vtt(lines) {
	return 'WEBVTT\\n\\n' + lines.map((text, i) => {
		const a = String(Math.floor(i * 4 / 60)).padStart(2, '0') + ':' + String(i * 4 % 60).padStart(2, '0') + '.000';
		const b = String(Math.floor((i * 4 + 3) / 60)).padStart(2, '0') + ':' + String((i * 4 + 3) % 60).padStart(2, '0') + '.000';
		return '00:' + a + ' --> 00:' + b + '\\n' + text;
	}).join('\\n\\n') + '\\n';
}
const SAME_OLD = vtt(Array.from({ length: 45 }, (_, i) => 'Old translation line ' + (i + 1)));
const DUB_LINES = vtt(Array.from({ length: 45 }, (_, i) => '[sound] Dub caption line ' + (i + 1)));
const SUB_LINES = vtt(Array.from({ length: 45 }, (_, i) => 'Sub translation line ' + (i + 1)));
function ass(part) {
	const events = Array.from({ length: 45 }, (_, i) => 'Dialogue: 0,0:00:' + String(i * 4 % 60).padStart(2, '0') + '.00,0:00:' + String((i * 4 + 3) % 60).padStart(2, '0') + '.00,Default,,0,0,0,,Revised dub translation part ' + part + ' line ' + (i + 1)).join('\\n');
	return '[Script Info]\\nScriptType: v4.00+\\n[Events]\\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\\n' + events;
}
const files445642 = ['sav1or-memories-s01e01-magnetic-rose-bd-1080p-av1-opus-multi-dual-audio-mkv.1126397', 'sav1or-memories-s01e02-stink-bomb-bd-1080p-av1-opus-multi-dual-audio-mkv.1126398', 'sav1or-memories-s01e03-cannon-fodder-bd-1080p-av1-opus-dual-audio-mkv.1126399'];
const files999001 = ['decoy-memories-s01e01-mkv.1', 'decoy-memories-s01e02-mkv.2', 'decoy-memories-s01e03-mkv.3'];
globalThis.fetch = async (input, init) => {
	const address = typeof input === 'string' ? input : (input.url ?? String(input));
	const url = new URL(address);
	if (url.hostname === 'zokoanime.video') {
		const m = /^\\/stream\\/mal\\/(\\d+)\\/(\\d+)\\/(sub|dub)$/.exec(url.pathname);
		if (m && m[1] === '1462' && ['1', '2', '3'].includes(m[2])) return new Response(blob(m[2], m[3], 1462), { headers: { 'content-type': 'text/html' } });
		if (m && m[1] === '16498' && m[2] === '1') return new Response(blob(m[2], m[3], 16498), { headers: { 'content-type': 'text/html' } });
		return new Response('<p>404</p>', { status: 404 });
	}
	if (url.hostname === 'hls.dramahot.top') {
		if (url.pathname === '/vtt/1462/1/sub.vtt' || url.pathname === '/vtt/1462/1/dub.vtt') return new Response(SAME_OLD, { headers: { 'content-type': 'text/vtt' } });
		if (url.pathname === '/vtt/16498/1/sub.vtt') return new Response(SUB_LINES, { headers: { 'content-type': 'text/vtt' } });
		if (url.pathname === '/vtt/16498/1/dub.vtt') return new Response(DUB_LINES, { headers: { 'content-type': 'text/vtt' } });
		return new Response('', { status: 404 });
	}
	if (url.hostname === 'graphql.anilist.co') {
		return Response.json({ data: { Page: { media: [{ idMal: 1462, title: { romaji: 'Memories', english: 'Memories' }, startDate: { year: 1995 }, episodes: 3, format: 'MOVIE', genres: ['Drama'], tags: [] }] } } });
	}
	if (url.hostname === 'api.themoviedb.org') {
		if (url.pathname.includes('/search/movie')) return Response.json({ results: [{ id: 11782, title: 'Memories', original_language: 'ja', release_date: '1995-12-23', genre_ids: [16] }] });
		if (url.pathname.includes('/movie/11782')) return Response.json({ id: 11782, title: 'Memories', original_title: 'Memories', original_language: 'ja', release_date: '1995-12-23', runtime: 113, genres: [{ id: 16, name: 'Animation' }], production_countries: [{ iso_3166_1: 'JP' }] });
	}
	if (url.hostname === 'feed.animetosho.net') {
		const q = url.searchParams.get('q') || '';
		if (/memories/i.test(q)) return Response.json([
			{ id: 999001, title: 'Memories (1995) [Dual Audio] [BD 1080p x265 AAC]', num_files: 3 },
			{ id: 445642, title: '[Sav1or] Memories (1995) (EN|FR) [BD][1080p][AV1][OPUS][Multi Dual Audio]', num_files: 3 },
			{ id: 268056, title: 'Memories.1995.1080p.BRRip.AAC5.1.x264-Rapta', num_files: 1 }
		]);
		return Response.json([]);
	}
	if (url.hostname === 'animetosho.net') {
		if (url.pathname === '/view/445642') return new Response('animetosho\\n' + files445642.map((f) => '<a href="/file/' + f + '">' + f + '</a>').join('\\n'), { headers: { 'content-type': 'text/html' } });
		if (url.pathname === '/view/999001') return new Response('animetosho\\n' + files999001.map((f) => '<a href="/file/' + f + '">' + f + '</a>').join('\\n'), { headers: { 'content-type': 'text/html' } });
		if (url.pathname === '/view/268056') return new Response('<html>animetosho <a href="/download/268056/subs/file/1231350">Full SRT [eng, SRT]</a></html>', { headers: { 'content-type': 'text/html' } });
		const partFile = files445642.findIndex((f) => url.pathname === '/file/' + f);
		if (partFile >= 0) return new Response('<html>animetosho <a href="/download/445642/subs/file/' + (2243791 + partFile) + '">Dialogue [eng, ASS]</a>\\n<a href="/download/445642/subs/file/' + (2243795 + partFile) + '">Dialogue [fre, ASS]</a></html>', { headers: { 'content-type': 'text/html' } });
		if (files999001.some((f) => url.pathname === '/file/' + f)) return new Response('<html>animetosho <a href="/download/999001/subs/file/1">Full [eng, PGS]</a></html>', { headers: { 'content-type': 'text/html' } });
		if (url.pathname === '/download/268056/subs/file/1231350') {
			const srt = Array.from({ length: 45 }, (_, i) => (i + 1) + '\\n00:00:' + String(i * 4 % 60).padStart(2, '0') + ',000 --> 00:00:' + String((i * 4 + 3) % 60).padStart(2, '0') + ',000\\nFull film line ' + (i + 1)).join('\\n\\n') + '\\n';
			return new Response(srt, { headers: { 'content-type': 'application/octet-stream' } });
		}
		const dl = /^\\/download\\/445642\\/subs\\/file\\/(\\d+)$/.exec(url.pathname);
		if (dl) { const n = Number(dl[1]) - 2243791; if (n >= 0 && n < 3) return new Response(ass(n + 1), { headers: { 'content-type': 'application/octet-stream' } }); }
		return new Response('', { status: 404 });
	}
	return real(input, init);
};
`);

let bad = 0;
const check = (what, ok, more) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (${JSON.stringify(more).slice(0, 800)})`}`); if (!ok) bad++; };

await offlineRun({
	library: own, work, first,
	async test(_page, base) {
		const subtitles = async (mal, part, kind, audio) => {
			const params = new URLSearchParams({ title: mal === 1462 ? 'Memories' : 'Attack on Titan', type: 'movie', year: mal === 1462 ? '1995' : '2013', share: `hianime:${mal}:${part}:${kind}`, ...(audio ? { audio } : {}) });
			return fetch(`${base}/api/watch/subtitles?${params}`).then((r) => r.json());
		};
		const partUrl = (part) => `/download/445642/subs/file/${2243791 + part - 1}`;
		for (const part of [1, 2, 3]) {
			const dub = await subtitles(1462, part, 'dub', 'dub');
			const first = dub[0];
			check(`part ${part} dub: the revised translation for this part is first and on by default`,
				first?.source === 'AnimeTosho' && first.url.endsWith(partUrl(part)) && first.default === true && first.dubTrack === true, dub.slice(0, 3));
			const hi = dub.filter((s) => s.source === 'HiAnime');
			if (part === 1) check('part 1 dub: HiAnime\'s file is identical to the sub\'s, so NOT marked as dub captions',
				hi.length === 1 && !hi[0].dubTrack && !hi[0].default, hi);
			else check(`part ${part} dub: HiAnime has no caption track for this part`, hi.length === 0, hi);
			const sub = await subtitles(1462, part, 'sub', '');
			check(`part ${part} sub: the revised translation for this part is first and on by default`,
				sub[0]?.source === 'AnimeTosho' && sub[0].url.endsWith(partUrl(part)) && sub[0].default === true && !sub[0].dubTrack, sub.slice(0, 3));
		}
		// Whole-film copy (7Movies): its own full-film subtitle, not just one part's.
		const whole = await fetch(`${base}/api/watch/subtitles?${new URLSearchParams({ title: 'Memories', type: 'movie', year: '1995' })}`).then((r) => r.json());
		check('whole-film copy: its own full-film subtitle is first and on (not a single part\'s)',
			whole[0]?.source === 'AnimeTosho' && whole[0].url.endsWith('/download/268056/subs/file/1231350') && whole[0].default === true, whole.slice(0, 3));
		const aot = await subtitles(16498, 1, 'dub', 'dub');
		check('a dub with captions of its own (Attack on Titan): HiAnime\'s distinct dub track is first and on',
			aot[0]?.source === 'HiAnime' && aot[0].url.endsWith('/vtt/16498/1/dub.vtt') && aot[0].dubTrack === true && aot[0].default === true, aot.slice(0, 3));
		// The other anime sites' parts (AniPM, AnimeSuge, Animegg) get the same part-specific revised translation.
		for (const [share, part, audio] of [['anipm:settlar:483:2:dub', 2, 'dub'], ['animesuge:483:3:sub', 3, ''], ['animegg:series:memories:2:sub', 2, '']]) {
			const params = new URLSearchParams({ title: 'Memories', type: 'movie', year: '1995', share, ...(audio ? { audio } : {}) });
			const list = await fetch(`${base}/api/watch/subtitles?${params}`).then((r) => r.json());
			check(`${share.split(':')[0]} part ${part}: the revised translation for this part is first and on`,
				list[0]?.source === 'AnimeTosho' && list[0].url.endsWith(partUrl(part)) && list[0].default === true, list.slice(0, 3));
		}

		const answer = await fetch(`${base}/api/watch/resolve?${new URLSearchParams({ title: 'Memories', type: 'movie', year: '1995', nostream: '1' })}`).then((r) => r.json());
		const hi = (answer.files ?? []).filter((f) => f.source === 'HiAnime');
		const expected = ['HiAnime · Part 1 · Japanese audio', 'HiAnime · Part 1 · English dub', 'HiAnime · Part 2 · Japanese audio', 'HiAnime · Part 2 · English dub', 'HiAnime · Part 3 · Japanese audio', 'HiAnime · Part 3 · English dub'];
		check('all three parts of Memories are listed, sub and dub', hi.length === 6 && expected.every((name) => hi.some((f) => f.name === name)), hi.map((f) => f.name));
		check('each part keeps its own share key', hi.some((f) => f.shareKey === 'hianime:1462:3:dub') && hi.some((f) => f.shareKey === 'hianime:1462:2:sub'), hi.map((f) => f.shareKey));
		check('each HiAnime copy is marked as a part (so a whole-film copy plays by default)', hi.every((f) => f.part >= 1 && f.part <= 3), hi.map((f) => f.part));
	}
});
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
