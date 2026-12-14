const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const DAY_AND_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * A release day said so it can't be read two ways (owner, 2026-12-11: a film out 6 days ago said
 * "Friday", and nobody could tell last Friday from next Friday). Dates are YYYY-MM-DD.
 *
 * Today, Yesterday, Tomorrow; "3 days ago" / "In 3 days" within the week; otherwise the date
 * ("Dec 4"), with the year when it isn't this year's.
 */
export function relativeDay(date: string, today: string): string {
	const at = (d: string) => {
		const [y, m, day] = d.split('-').map(Number);
		return new Date(y, m - 1, day);
	};
	const then = at(date);
	const now = at(today);
	if (Number.isNaN(then.getTime()) || Number.isNaN(now.getTime())) return '';
	const n = Math.round((then.getTime() - now.getTime()) / 86_400_000);
	if (n === 0) return 'Today';
	if (n === -1) return 'Yesterday';
	if (n === 1) return 'Tomorrow';
	if (n < 0 && n > -7) return `${-n} days ago`;
	if (n > 0 && n < 7) return `In ${n} days`;
	return (then.getFullYear() === now.getFullYear() ? DAY : DAY_AND_YEAR).format(then);
}
