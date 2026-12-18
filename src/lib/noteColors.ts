/*
 * The notes editor's text colors and highlights. What's saved in a note is the exact `value` below, which only
 * says which color it is: noteBody.css turns each into a shade that reads well on the theme that's on. So a
 * color picked in the dark theme is fine in the light one. To change how one looks, change noteBody.css; to add
 * one, add it in both files.
 */
export type NoteColor = { name: string; value: string };

export const TEXT_COLORS: NoteColor[] = [
	{ name: 'Gray', value: 'rgb(130, 130, 131)' },
	{ name: 'Red', value: 'rgb(224, 62, 62)' },
	{ name: 'Orange', value: 'rgb(217, 115, 13)' },
	{ name: 'Yellow', value: 'rgb(203, 160, 20)' },
	{ name: 'Green', value: 'rgb(43, 147, 72)' },
	{ name: 'Blue', value: 'rgb(37, 116, 219)' },
	{ name: 'Purple', value: 'rgb(144, 83, 190)' },
	{ name: 'Pink', value: 'rgb(205, 76, 148)' }
];

export const HIGHLIGHTS: NoteColor[] = [
	{ name: 'Yellow', value: 'rgb(255, 221, 87)' },
	{ name: 'Orange', value: 'rgb(255, 168, 88)' },
	{ name: 'Red', value: 'rgb(255, 120, 117)' },
	{ name: 'Green', value: 'rgb(110, 207, 130)' },
	{ name: 'Blue', value: 'rgb(106, 176, 255)' },
	{ name: 'Purple', value: 'rgb(190, 142, 240)' }
];

/** "No color": the browser has no command that takes one away, so these are put on and never saved. */
export const NO_COLOR = 'rgb(1, 2, 3)';
export const NO_HIGHLIGHT = 'rgb(1, 2, 4)';

const known = new Set([...TEXT_COLORS, ...HIGHLIGHTS].map((color) => color.value));

/** Whether a color is one of the editor's own. Others (from a pasted web page) would be unreadable on some theme. */
export const isNoteColor = (value: string): boolean => known.has(value.trim());
