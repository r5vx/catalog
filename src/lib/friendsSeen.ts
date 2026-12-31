/**
 * The line under a title's scores: which friends watched it, are watching it, and whether you did too.
 * "You and Ann watched this", "You, Ann and Ben watched this", "Ann watched this · Ben is watching this".
 */

export type SeenFriend = { name: string; watching?: boolean };

/** "Ann", "Ann and Ben", "Ann and 3 others". */
export const who = (names: string[]) =>
	names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;

/** The whole line, or '' when there is nothing to say. `watched`: your own status is Completed, Rewatching or Caught up. */
export function friendsSeenLine(watched: boolean, friends: SeenFriend[]): string {
	if (!friends.length) return '';
	const done = friends.filter((f) => !f.watching).map((f) => f.name);
	const going = friends.filter((f) => f.watching).map((f) => f.name);
	const watchedLine = !done.length
		? (watched ? 'You watched this' : '')
		: watched
			? (done.length === 1 ? `You and ${done[0]} watched this` : `You, ${who(done)} watched this`)
			: `${who(done)} watched this`;
	const watching = going.length
		? `${who(going)} ${going.length === 1 ? 'is' : 'are'} watching this`
		: '';
	return [watchedLine, watching].filter(Boolean).join(' · ');
}
