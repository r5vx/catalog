/**
 * Subtitle timing maths and helpers: padded subtitle lines, word matches away from a wrong
 * listening hint, DASH sound tracks, and turning Whisper words into SRT cues.
 *   node scripts/dev/subtitle-timing-test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';

const lib = new URL('../../src/lib/', import.meta.url);
const source = (path) => new URL(`${path}.ts`, lib).href;
registerHooks({
	resolve(id, context, next) {
		if (id.startsWith('$lib/')) return { shortCircuit: true, url: source(id.slice(5)) };
		if (context.parentURL?.split('?')[0].endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts') && !id.endsWith('.js')) {
			return { shortCircuit: true, url: new URL(`${id}.ts`, context.parentURL).href };
		}
		return next(id, context);
	},
	load(url, context, next) {
		if (!new URL(url).pathname.endsWith('.ts')) return next(url, context);
		return {
			shortCircuit: true,
			format: 'module',
			source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
		};
	}
});

const { fitDelays, spoken, FRAME } = await import(source('subtitleAlign'));
const { matchWords } = await import(source('wordTiming'));
const { dashSoundTrack, soundTrackFor } = await import(source('soundTrack'));
const { cuesFromWords, wordsFromChunks, wrapCaption } = await import(source('autoCaptionCues'));

/* -------- a subtitle file whose lines stay up 4 s longer than their speech still fits -------- */
{
	let seed = 1234567;
	const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
	const voice = [];
	const cues = [];
	let at = 5;
	for (let i = 0; i < 100; i++) {
		const length = 1.1 + rnd() * 2.2;
		voice.push([at, at + length]);
		cues.push({ start: at, end: at + length + 4, text: `Line ${i} of speech` });
		at += 5 + rnd() * 16;
	}
	const speech = new Float32Array(Math.ceil((at + 5) / FRAME));
	for (const [from, to] of voice) {
		for (let f = Math.floor(from / FRAME); f < Math.ceil(to / FRAME) && f < speech.length; f++) speech[f] = 1;
	}
	const plan = fitDelays(speech, spoken(cues));
	assert.ok(plan?.fits, 'lines lingering 4 s after their speech are timed, not called a mismatch');
	assert.ok(Math.abs(plan.steps[0].delay) <= 1.5, `the delay stays near zero: ${JSON.stringify(plan.steps)}`);
}

/* -------- lyrics written as character codes are still recognised as songs -------- */
{
	const lyrical = Array.from({ length: 50 }, (_, i) => ({ start: i * 4, end: i * 4 + 2, text: '&#9834; la la la' }));
	assert.equal(spoken(lyrical).length, 50);
	assert.ok(spoken(lyrical).every((cue) => cue.sung), 'numeric lyrics make a musical');
	const withSigns = Array.from({ length: 50 }, (_, i) => ({ start: i * 4, end: i * 4 + 2, text: `Said line ${i}` }));
	withSigns.push(...Array.from({ length: 10 }, (_, i) => ({ start: i * 4 + 2, end: i * 4 + 3, text: 'SIGN', song: true })));
	const kept = spoken(withSigns);
	assert.equal(kept.length, 50);
	assert.ok(kept.every((cue) => !cue.sung && !cue.song));
}

/* -------- words matched 80 s away from where a wrong listening hint put them -------- */
{
	const cues = [{ start: 100, end: 102, text: 'the quick brown fox jumps' }];
	const heard = [
		{ w: 'the', at: 10 },
		{ w: 'quick', at: 10.2 },
		{ w: 'brown', at: 10.4 },
		{ w: 'the', at: 400 },
		{ w: 'quick', at: 400.2 },
		{ w: 'brown', at: 400.4 }
	];
	const wrongHint = { steps: [{ from: 0, delay: 80 }], fits: true, clear: 0.5, rate: 1 };
	const points = matchWords(cues, heard, 0, 30, wrongHint);
	assert.equal(points.length, 1, 'one point for the line');
	assert.equal(points[0].off, -90, 'the true offset (10 - 100), not the hint or the far repeat');
	const noFar = matchWords(cues, [{ w: 'the', at: 400 }, { w: 'quick', at: 400.2 }, { w: 'brown', at: 400.4 }], 0, 30, null);
	assert.equal(noFar.length, 0, 'a common phrase said three minutes away is not this line');
}

/* -------- DASH sound track: audio set by language, SegmentTimeline, $Number$ -------- */
{
	const mpd = `<?xml version="1.0"?>
<MPD mediaPresentationDuration="PT30S">
  <BaseURL>https://cdn.example/film/</BaseURL>
  <Period>
    <AdaptationSet lang="en" contentType="audio" id="2"><Role schemeIdUri="x" value="main"/>
      <Representation id="a1" mimeType="audio/webm" codecs="opus" bandwidth="90000">
        <SegmentTemplate timescale="1000" initialization="en/init.webm" media="en/$Number$.webm" startNumber="1">
          <SegmentTimeline><S t="0" d="6000" r="1"/><S t="12000" d="5000"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>
    <AdaptationSet lang="ru" contentType="audio" id="1">
      <Representation id="a2" mimeType="audio/webm" codecs="opus" bandwidth="80000">
        <SegmentTemplate timescale="1000" initialization="ru/init.webm" media="ru/$Number$.webm" startNumber="7">
          <SegmentTimeline><S t="0" d="6000"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
	const en = dashSoundTrack(mpd, 'https://origin.example/api/watch/relay?u=mpd&dash=1', 'en');
	assert.ok(en);
	assert.equal(en.init, 'https://cdn.example/film/en/init.webm');
	assert.equal(en.pieces.length, 3);
	assert.deepEqual(en.pieces.map((p) => [p.at, p.length]), [[0, 6], [6, 6], [12, 5]]);
	assert.equal(en.pieces[1].url, 'https://cdn.example/film/en/2.webm');
	assert.equal(en.duration, 17);
	const ru = dashSoundTrack(mpd, 'https://origin.example/api/watch/relay?u=mpd&dash=1', 'ru');
	assert.ok(ru);
	assert.equal(ru.pieces[0].url, 'https://cdn.example/film/ru/7.webm');
	assert.equal(ru.pieces.length, 1);
	// (A relayed manifest's addresses are already full relay paths with &amp; in the XML.)
	const relayed = mpd.replace('https://cdn.example/film/', '/api/watch/relay?u=https%3A%2F%2Fcdn.example%2Ffilm%2F&amp;copy=x')
		.replace('en/init.webm', '/api/watch/relay?u=https%3A%2F%2Fcdn.example%2Ffilm%2Fen%2Finit.webm&amp;copy=x')
		.replace('en/$Number$.webm', '/api/watch/relay?u=https%3A%2F%2Fcdn.example%2Ffilm%2Fen%2F$Number$.webm&amp;copy=x');
	const fromRelay = dashSoundTrack(relayed, 'https://origin.example/api/watch/relay?u=mpd&dash=1', 'en');
	assert.equal(fromRelay?.pieces[0].url, 'https://origin.example/api/watch/relay?u=https%3A%2F%2Fcdn.example%2Ffilm%2Fen%2F1.webm&copy=x');

/* -------- DASH multi-Period: same language at another ordinal, same init joins, new init stops -------- */
{
	const multi = `<?xml version="1.0"?>
<MPD>
  <BaseURL>https://cdn.example/m/</BaseURL>
  <Period start="PT0S" duration="PT10S">
    <AdaptationSet lang="en" contentType="audio">
      <Representation id="e1" mimeType="audio/webm" codecs="opus" bandwidth="1">
        <SegmentTemplate timescale="1000" initialization="init.webm" media="p1/$Number$.webm" startNumber="0"><SegmentTimeline><S t="0" d="4000" r="1"/></SegmentTimeline></SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
  <Period start="PT10S" duration="PT10S">
    <AdaptationSet lang="fr" contentType="audio">
      <Representation id="f1" mimeType="audio/webm" codecs="opus" bandwidth="1">
        <SegmentTemplate timescale="1000" initialization="fr-init.webm" media="fr/$Number$.webm" startNumber="1"><SegmentTimeline><S t="0" d="10000"/></SegmentTimeline></SegmentTemplate>
      </Representation>
    </AdaptationSet>
    <AdaptationSet lang="en" contentType="audio">
      <Representation id="e2" mimeType="audio/webm" codecs="opus" bandwidth="1">
        <SegmentTemplate timescale="1000" initialization="init.webm" media="p2/$Number$.webm" startNumber="3"><SegmentTimeline><S t="0" d="5000"/></SegmentTimeline></SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
  <Period start="PT20S" duration="PT10S">
    <AdaptationSet lang="en" contentType="audio">
      <Representation id="e3" mimeType="audio/webm" codecs="opus" bandwidth="1">
        <SegmentTemplate timescale="1000" initialization="new-init.webm" media="p3/$Number$.webm" startNumber="1"><SegmentTimeline><S t="0" d="10000"/></SegmentTimeline></SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
	const multiTrack = dashSoundTrack(multi, 'https://origin.example/mpd', 'en');
	assert.ok(multiTrack);
	assert.equal(multiTrack.init, 'https://cdn.example/m/init.webm');
	assert.deepEqual(multiTrack.pieces.map((p) => [p.url.replace('https://cdn.example/m/', ''), p.at, p.length]), [
		['p1/0.webm', 0, 4], ['p1/1.webm', 4, 4], ['p2/3.webm', 10, 5]
	]);
	assert.equal(multiTrack.duration, 15);
}
}

/* -------- HLS with no separate audio track: its lowest stream's pieces carry the sound -------- */
{
	const oldFetch = globalThis.fetch;
	const pages = {
		'https://cdn.example/master.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nhigh/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=120000\nlow/index.m3u8\n',
		'https://cdn.example/low/index.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg0.ts\n#EXTINF:5,\nseg1.ts\n',
		'https://cdn.example/dual.m3u8': '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",DEFAULT=YES,URI="sound/en.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900000,AUDIO="a"\npicture/index.m3u8\n',
		'https://cdn.example/sound/en.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na0.ts\n#EXTINF:4,\na1.ts\n'
	};
	try {
		globalThis.fetch = async (url) => {
			const address = String(url);
			if (address.endsWith('.mp4')) return new Response(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]), { headers: { 'content-type': 'video/mp4' } });
			if (address.endsWith('.html')) return new Response('<html><body>Not a playlist</body></html>', { headers: { 'content-type': 'text/html' } });
			return new Response(pages[address] ?? '', { status: pages[address] ? 200 : 404, headers: pages[address] ? { 'content-type': 'application/vnd.apple.mpegurl' } : {} });
		};
		assert.equal(await soundTrackFor('https://cdn.example/film.mp4', 'en'), null, 'a plain video file is not read as a playlist');
		assert.equal(await soundTrackFor('https://cdn.example/page.html', 'en'), null, 'an HTML page is not read as a playlist');
		const muxed = await soundTrackFor('https://cdn.example/master.m3u8', 'en');
		assert.equal(muxed?.pieces.length, 2, 'the lowest stream playlist is read');
		assert.equal(muxed?.pieces[0].url, 'https://cdn.example/low/seg0.ts');
		assert.equal(muxed?.duration, 11);
		const separate = await soundTrackFor('https://cdn.example/dual.m3u8', 'en');
		assert.equal(separate?.pieces[0].url, 'https://cdn.example/sound/a0.ts', 'a named audio rendition still wins');
	} finally {
		globalThis.fetch = oldFetch;
	}
}

/* -------- Whisper words and chunks become readable, non-overlapping SRT cues -------- */
{
	const chunks = [
		{ text: ' Hello', timestamp: [0.2, 0.5] },
		{ text: ' world.', timestamp: [0.5, 0.9] },
		{ text: '[BLANK_AUDIO]', timestamp: [1, 2] },
		{ text: ' good', timestamp: [3, 3.4] },
		{ text: ' morning', timestamp: [3.4, 4] }
	];
	const words = wordsFromChunks(chunks, 10);
	assert.deepEqual(words.map((w) => [w.text, +w.start.toFixed(2), +w.end.toFixed(2)]), [
		['Hello', 10.2, 10.5], ['world.', 10.5, 10.9], ['good', 13, 13.4], ['morning', 13.4, 14]
	]);
	const split = wordsFromChunks([{ text: 'good morning', timestamp: [1, 2] }], 0);
	assert.deepEqual(split.map((w) => [w.text, w.start, w.end]), [['good', 1, 1.5], ['morning', 1.5, 2]]);
	const cues = cuesFromWords(words, 20);
	assert.equal(cues[0].text, 'Hello world.');
	assert.ok(cues[0].end >= 10.9 && cues[0].end <= cues[1].start, 'cues do not overlap');
	assert.equal(cues[1].text, 'good morning');
	assert.ok(cues[1].start >= 13);
	const long = wrapCaption('This is a fairly long subtitle line that has to be wrapped across two lines neatly');
	assert.ok(long.includes('\n') && long.split('\n').every((line) => line.length <= 42), long);
	const many = cuesFromWords(Array.from({ length: 40 }, (_, i) => ({ text: `word${i}`, start: i * 0.2, end: i * 0.2 + 0.18 })));
	assert.ok(many.length >= 2 && many.every((cue, i) => i === 0 || cue.start > many[i - 1].start));
}
console.log('subtitle timing tests passed');
