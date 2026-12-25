/*
 * The lines of a subtitle file, whichever kind it is: how they're written, and how their words are drawn. Shared by the
 * player and the computer (downloads, the Roku's captions, subtitles read from pictures).
 */

/** When a line shows, in seconds, and its words. */
export type TimedLine = { start: number; end: number; text: string };

function srtTime(seconds: number): string {
	const ms = Math.max(0, Math.round(seconds * 1000));
	const two = (n: number) => String(n).padStart(2, '0');
	return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
}

/** Lines as an SRT file. */
export const toSrt = (lines: TimedLine[]): string =>
	lines.map(({ start, end, text }, i) => `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}\n`).join('\n');

/**
 * A MicroDVD file ("{125}{200}Hello.|How are you?": counted in pictures instead of seconds) as SRT; anything else as it
 * is. Its first line may say how many pictures a second ("{1}{1}25"); without one, a film's 23.976.
 */
export function framesToSrt(text: string): string {
	if (!/^\s*\{\d+\}\{\d*\}/.test(text)) return text;
	const lines = text.split(/[\r\n]+/).flatMap((line) => {
		const [, from, to, words] = /^\s*\{(\d+)\}\{(\d*)\}(.*)$/.exec(line) ?? [];
		return words ? [{ from: Number(from), to: Number(to), words }] : [];
	});
	const said = lines[0]?.from <= 1 ? /^(\d+(?:[.,]\d+)?)\s*(?:fps)?\s*$/i.exec(lines[0].words)?.[1] : undefined;
	if (said) lines.shift();
	const rate = Number(said?.replace(',', '.')) || 23.976;
	return toSrt(
		lines.map(({ from, to, words }, i) => ({
			start: from / rate,
			// (One without an end stays for three seconds, or until the next.)
			end: to > from ? to / rate : Math.min(from / rate + 3, (lines[i + 1]?.from ?? Infinity) / rate),
			text: words
				.split('|')
				.map((part) => {
					const plain = part.replace(/\{[a-z]:[^}]*\}/gi, '').trim();
					return plain && (/\{y:[^}]*i/.test(part) || /\{Y:[^}]*i/.test(words)) ? `<i>${plain}</i>` : plain;
				})
				.join('\n')
		}))
	);
}

const CODES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '\u200e', rlm: '\u200f' };

/** A file's codes as the characters they stand for: "I&#39;m" is "I'm", and WebVTT's "&amp;" is "&". */
export const withoutCodes = (text: string): string =>
	text.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]{2,4}));/gi, (all, number?: string, hex?: string, name = '') =>
		number || hex ? String.fromCodePoint(number ? Number(number) : parseInt(hex!, 16)) : (CODES[name.toLowerCase()] ?? all)
	);

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** A line's words as HTML to draw. Subtitle files come from strangers: only italic, bold and underline get through. */
export const safeSubHtml = (text: string): string =>
	text
		.replace(/<\/?(?:font|span|c|v|lang|ruby|rt)\b[^>]*>/gi, '')
		.split(/(<\/?[ibu]>)/i)
		.map((part, i) => (i % 2 ? part.toLowerCase() : withoutCodes(part).replace(/[&<>"']/g, (ch) => ESCAPES[ch])))
		.join('');

/** The words alone, of a line drawn by `safeSubHtml`. */
export const plainSubText = (html: string): string => withoutCodes(html.replace(/<[^>]*>/g, ''));
