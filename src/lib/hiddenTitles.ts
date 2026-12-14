/**
 * How a title kept from friends is noted ("Hide from friends"): by its name and, where it's known, its id.
 * The server keeps the notes (src/lib/server/online.ts) and the menus look for them, so both write them
 * here. Home's menu left out the punctuation: "Spider-Man: No Way Home" always offered Hide from friends,
 * and couldn't be shown again from there (2026-12-14).
 */
export function hiddenMarks(title?: string | null, key?: string | null): string[] {
	const marks: string[] = [];
	if (title?.trim()) marks.push(`t:${title.trim().toLowerCase()}`);
	if (key?.trim()) marks.push(`k:${key.trim().toLowerCase()}`);
	return marks;
}
