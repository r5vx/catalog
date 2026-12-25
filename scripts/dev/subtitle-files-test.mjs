/**
 * Subtitle files of every kind as the player and downloads take them in (src/lib/subtitleText.ts, subtitleFormats.ts):
 *   node scripts/dev/subtitle-files-test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const { subtitleText } = await import('../../src/lib/subtitleText.ts');
const { framesToSrt, plainSubText, safeSubHtml, toSrt, withoutCodes } = await import('../../src/lib/subtitleFormats.ts');

/* ------------------------------------------------ MicroDVD: counted in pictures */

const srt = (...lines) => lines.map(([start, end, text], i) => `${i + 1}\n${start} --> ${end}\n${text}\n`).join('\n');
assert.equal(framesToSrt('{1}{1}25\r\n{25}{75}Hello.|How are you?\r\n{100}{}{y:i}Fine.\r\n'), srt(['00:00:01,000', '00:00:03,000', 'Hello.\nHow are you?'], ['00:00:04,000', '00:00:07,000', '<i>Fine.</i>']), 'its first line says how many a second');
assert.equal(framesToSrt('{2398}{4795}{c:$0000ff}Red'), srt(['00:01:40,017', '00:03:19,992', 'Red']), 'a film’s 23.976 when nothing says');
assert.equal(framesToSrt('{0}{0}23,976fps\n{24}{48}{Y:i}Both|lines'), srt(['00:00:01,001', '00:00:02,002', '<i>Both</i>\n<i>lines</i>']));
assert.equal(framesToSrt('{25}{}One\n{50}{75}Two'), srt(['00:00:01,043', '00:00:02,085', 'One'], ['00:00:02,085', '00:00:03,128', 'Two']), 'without an end: until the next one');
for (const other of ['1\n00:00:01,000 --> 00:00:02,000\n{\\an8}Up here\n', '[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi', 'Not subtitles at all', '']) assert.equal(framesToSrt(other), other);
// From the bytes, in an older character set.
assert.match(subtitleText(Uint8Array.from('{1}{1}25\n{25}{50}Bon app\xeatit', (one) => one.charCodeAt(0)), 'fr'), /00:00:01,000 --> 00:00:02,000\nBon appêtit/);
assert.equal(subtitleText(new TextEncoder().encode('﻿1\n00:00:01,000 --> 00:00:02,000\nÜber')), '1\n00:00:01,000 --> 00:00:02,000\nÜber');
console.log('PASS a file counted in pictures becomes one with times');

/* ------------------------------------------------ the words */

assert.equal(withoutCodes('I&#39;m &quot;fine&quot; &amp; &#x27;well&#x27;&nbsp;&hellip; AT&T; &#8217;'), 'I\'m "fine" & \'well\' &hellip; AT&T; ’');
assert.equal(safeSubHtml('Tom &amp; Jerry &lt;3 <i>"now"</i>'), 'Tom &amp; Jerry &lt;3 <i>&quot;now&quot;</i>', 'a WebVTT file’s own codes aren’t shown as they are');
assert.equal(safeSubHtml('<c.yellow>Yes</c> <FONT color="red">no</FONT> <B>so</B>'), 'Yes no <b>so</b>');
for (const bad of ['<img src=x onerror=alert(1)>', '&lt;img src=x onerror=alert(1)&gt;', '<script>x</script>', '&#60;script&#62;']) {
	assert.doesNotMatch(safeSubHtml(bad), /<(?!\/?[ibu]>)/, `nothing else gets through: ${bad}`);
}
for (const line of ["I'm here", 'a < b && c > d', '"Quoted"', 'AT&amp;T']) assert.equal(plainSubText(safeSubHtml(line)), withoutCodes(line));
assert.equal(plainSubText(safeSubHtml('<i>Well</i>, <b>now</b>')), 'Well, now');
// What a download's captions are written with: the player's lines, as words again.
assert.equal(toSrt([{ start: 0.5, end: 3661.25, text: withoutCodes(safeSubHtml("<i>I'm</i> \"back\"")) }]), srt(['00:00:00,500', '01:01:01,250', '<i>I\'m</i> "back"']));
console.log('PASS words come out as they were written, and nothing but italics, bold and underline gets on the page');
