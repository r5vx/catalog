/** Text taken out of a site's page or feed, as it reads there. */

const NAMED: Record<string, string> = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', times: '×', hellip: '…',
	ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', oslash: 'ø', szlig: 'ß'
};
const MARKS: Record<string, string> = {
	acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327', ring: '\u030a'
};

/** "Ocean&#8217;s Eleven &amp; Pok&eacute;mon" → "Ocean’s Eleven & Pokémon". One it doesn't know stays. */
export const decodeText = (text: string): string =>
	text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, digits?: string, hex?: string, name?: string) => {
		if (!name) {
			const code = digits ? Number(digits) : parseInt(hex!, 16);
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
		}
		const [, letter, mark] = /^([a-z])(acute|grave|circ|uml|tilde|cedil|ring)$/i.exec(name) ?? [];
		return letter ? (letter + MARKS[mark.toLowerCase()]).normalize('NFC') : (NAMED[name.toLowerCase()] ?? all);
	});

/** A piece of a page without its tags, on one line. */
export const pageText = (html: string): string => decodeText(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
