import { PROFILE_COLORS } from '$lib/constants';

/** The color behind someone's letter when they have no picture: the same person always gets the same one. */
export const letterColor = (id: string) => PROFILE_COLORS[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % PROFILE_COLORS.length];

/** 1–2 uppercase initials for a person without a portrait ("Tom Holland" → "TH", "Zendaya" → "ZE"). */
export function initialsOf(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return '?';
	if (words.length === 1) return [...words[0]].slice(0, 2).join('').toUpperCase();
	return (([ ...words[0] ][0] ?? '') + ([ ...words[words.length - 1] ][0] ?? '')).toUpperCase();
}
