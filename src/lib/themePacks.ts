/**
 * Catalog themes (owner, 2026-12-10: "custom catalog themes … like valorant font/text images
 * … and make sure it is like everywhere in catalog"). Each is a whole look: colors, fonts,
 * corners, a drawn background and the Catalog logo set in the theme's own letters. The colors
 * and everything else live in src/app.css under :root[data-theme='…'], so every page that uses
 * the theme tokens follows. Here: the list for Settings, and each theme's accent, which wins over
 * the highlight color picked in Personalization while the theme is on.
 *
 * The fonts are free Google fonts in the same spirit, asked for by the stylesheet links in
 * src/app.html. No game's logo, characters or art are used: the shapes are drawn here.
 */
export type ThemePack = {
	value: string;
	label: string;
	desc: string;
	/** The swatch in Settings: background, then accent. */
	bg: string;
	accent: string;
	/** The Catalog logo's word, as the theme writes it (src/lib/Wordmark.svelte). */
	logo: string;
	/** For the card in Settings: the text color and the logo's letters. */
	ink: string;
	font: string;
	/** The theme's app icon (Settings → App icon → Theme icons): a circle in its color, with a ring in another. */
	icon: { bg: string; ring?: string };
	/** A logo drawn as shapes instead of set in a font (viewBox height 100). */
	drawn?: { width: number; shapes: string[] };
};

/*
 * Tactical's letters: hard, angled strokes on a 100-high grid, the A's legs split by a slit, the
 * corners cut. Our own shapes, in the spirit of tactical shooters' wordmarks. The whole alphabet,
 * so any word can be written in them (the Code's wording of the logo, src/lib/Wordmark.svelte).
 * Each letter: its width, then its paths (a path with a hole goes round the hole the other way).
 */
const TACTICAL_LETTERS: Record<string, [number, string[]]> = {
	A: [84, ['M0 100L31 0H49L18 100Z', 'M53 0L84 100H66L44 29Z']],
	B: [76, ['M0 0H56L76 20V38L68 50L76 62V80L56 100H0ZM17 17V42H52L59 35V24L52 17ZM17 58V83H52L59 76V65L52 58Z']],
	C: [76, ['M20 0H76V17H27L17 27V73L27 83H76V100H20L0 80V20Z']],
	D: [80, ['M0 0H60L80 20V80L60 100H0ZM17 17V83H53L63 73V27L53 17Z']],
	E: [70, ['M0 0H70L64 17H17V42H58L53 58H17V83H70V100H0Z']],
	F: [68, ['M0 0H68L62 17H17V42H56L51 58H17V100H0Z']],
	G: [80, ['M20 0H80V17H27L17 27V73L27 83H63V62H44V46H80V100H20L0 80V20Z']],
	H: [80, ['M0 0H17V42H63V0H80V100H63V58H17V100H0Z']],
	I: [17, ['M0 0H17V100H0Z']],
	J: [64, ['M47 0H64V80L44 100H0V83H40L47 76Z']],
	K: [80, ['M0 0H17V100H0Z', 'M17 45L55 0H77L30 56H17Z', 'M38 42L80 100H59L27 56Z']],
	L: [64, ['M0 0H18V83H64L58 100H0Z']],
	M: [96, ['M0 100V0H20L48 40L76 0H96V100H79V30L48 72L17 30V100Z']],
	N: [80, ['M0 100V0H18L63 68V0H80V100H62L17 32V100Z']],
	O: [84, ['M0 0H64L84 20V100H20L0 80ZM17 17V73L27 83H67V27L57 17Z']],
	P: [74, ['M0 0H54L74 20V45L54 65H17V100H0ZM17 17V48H50L57 41V24L50 17Z']],
	Q: [88, ['M0 0H64L84 20V100H20L0 80ZM17 17V73L27 83H67V27L57 17Z', 'M50 70H68L88 100H70Z']],
	R: [76, ['M0 0H54L74 20V45L60 59L76 100H58L44 65H17V100H0ZM17 17V48H50L57 41V24L50 17Z']],
	S: [74, ['M20 0H74V17H27L17 27V33L25 41H54L74 61V80L54 100H0V83H47L57 73V67L49 59H20L0 39V20Z']],
	T: [76, ['M0 0H76L70 17H6Z', 'M29 17H47V100H29Z']],
	U: [80, ['M0 0H17V73L27 83H53L63 73V0H80V80L60 100H20L0 80Z']],
	V: [84, ['M0 0H18L42 76L66 0H84L52 100H32Z']],
	W: [112, ['M0 0H18L32 70L48 0H64L80 70L94 0H112L90 100H72L56 34L40 100H22Z']],
	X: [84, ['M0 0H20L84 100H64Z', 'M64 0H84L20 100H0Z']],
	Y: [80, ['M0 0H20L40 40L60 0H80L49 58V100H31V58Z']],
	Z: [76, ['M0 0H76V17L24 83H76V100H0V83L52 17H0Z']],
	'0': [84, ['M0 0H64L84 20V100H20L0 80ZM17 17V73L27 83H67V27L57 17Z']],
	'1': [40, ['M4 14L26 0H40V100H23V22L4 32Z']],
	"'": [19, ['M2 0H19L11 34H0Z']],
	'’': [19, ['M2 0H19L11 34H0Z']],
	'.': [17, ['M0 83H17V100H0Z']],
	',': [19, ['M2 83H19L11 112H0Z']],
	'!': [17, ['M0 0H17V66H0Z', 'M0 83H17V100H0Z']],
	'?': [70, ['M0 0H50L70 20V45L50 60H43V70H26V45H43L53 38V24L46 17H0Z', 'M26 83H43V100H26Z']],
	'-': [50, ['M0 42H50V58H0Z']],
	'&': [84, ['M20 0H56L70 14V36L56 50L84 100H64L46 66L34 78H52L44 100H20L0 80V62L22 46L10 30V14ZM28 17L27 30L38 40L53 30V20L50 17Z']]
};
const GAP = 12;
const SPACE = 34;

/** A word in Tactical's letters (unknown characters leave a space). */
function drawnWord(text: string): { width: number; shapes: string[] } {
	let x = 0;
	const shapes: string[] = [];
	for (const ch of text.toUpperCase()) {
		const letter = TACTICAL_LETTERS[ch];
		if (!letter) {
			x += SPACE;
			continue;
		}
		const [width, paths] = letter;
		for (const d of paths) shapes.push(`<path transform="translate(${x} 0)" d="${d}"/>`);
		x += width + GAP;
	}
	return { width: Math.max(1, x - GAP), shapes };
}

export const THEME_PACKS: ThemePack[] = [
	{ value: 'synthwave', label: 'Synthwave', desc: 'Neon pink and cyan on a night grid', bg: '#160b2e', accent: '#ff4fd8', logo: 'Catalog', ink: '#f6ecff', font: "'Orbitron', sans-serif", icon: { bg: '#160b2e', ring: '#ff4fd8' } },
	{ value: 'pixel', label: 'Arcade', desc: 'Green screen and pixel letters', bg: '#050a06', accent: '#3dff6e', logo: 'CATALOG', ink: '#c8ffd0', font: "'Press Start 2P', monospace", icon: { bg: '#050a06', ring: '#3dff6e' } },
	{ value: 'noir', label: 'Noir', desc: 'Black and white film with gold', bg: '#0b0b0b', accent: '#d4af37', logo: 'Catalog', ink: '#f2f0ea', font: "'Playfair Display', Georgia, serif", icon: { bg: '#0b0b0b', ring: '#d4af37' } },
	{ value: 'blueprint', label: 'Blueprint', desc: 'White lines on drafting blue, stencil letters', bg: '#0f3460', accent: '#ffd23f', logo: 'CATALOG', ink: '#e8f1ff', font: "'Saira Stencil One', Impact, sans-serif", icon: { bg: '#0f3460', ring: '#e8f1ff' } },
	{ value: 'ember', label: 'Ember', desc: 'Glowing orange on charcoal, rising sparks', bg: '#140d0a', accent: '#ff7a1a', logo: 'catalog', ink: '#fff1e6', font: "'Bricolage Grotesque', system-ui, sans-serif", icon: { bg: '#140d0a', ring: '#ff7a1a' } },
	{ value: 'sakura', label: 'Sakura', desc: 'Cherry blossoms under a full moon', bg: '#190d22', accent: '#ff9ab8', logo: 'Catalog', ink: '#fdebf1', font: "'Kaisei Decol', Georgia, serif", icon: { bg: '#ffd3e1', ring: '#e0628f' } },
	{ value: 'tactical', label: 'Tactical', desc: 'Red and mint on navy, hard edges', bg: '#0f1923', accent: '#ff4655', logo: 'CATALOG', ink: '#ece8e1', font: "'Teko', Impact, sans-serif", icon: { bg: '#0f1923', ring: '#ff4655' }, drawn: drawnWord('CATALOG') },
	{ value: 'clown', label: 'Clown', desc: 'A red and cream big top with strings of lights, balloons and confetti', bg: '#1c070b', accent: '#ffc53d', logo: 'Catalog', ink: '#fff1d8', font: "'Rye', Georgia, serif", icon: { bg: '#e3142b', ring: '#ffc53d' } }
];

export const THEME_PACK_VALUES = THEME_PACKS.map((t) => t.value);

/** Matcha was replaced by Blueprint before it was ever released (owner: it looked like Sakura). */
const RENAMED: Record<string, string> = { matcha: 'blueprint' };

export const themePack = (theme: string | null | undefined): ThemePack | undefined =>
	THEME_PACKS.find((t) => t.value === (RENAMED[theme ?? ''] ?? theme));

/** Any words in a drawn theme's letters (only Tactical draws its letters), or null. */
export function drawnText(pack: ThemePack | undefined, text: string): { width: number; shapes: string[] } | null {
	return pack?.drawn ? drawnWord(text) : null;
}
