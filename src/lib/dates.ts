/**
 * Dates and times as Catalog writes them: "Oct 8", "Oct 8, 2026", "9:41 PM". Always in English here:
 * i18n/translate.ts writes them the language's own way, or leaves them when its "Dates and times"
 * switch is off (Settings → Language). Written the computer's way, an English Catalog on a German
 * computer had both.
 */
type When = string | number | Date;

/** A day with no time ("2026-10-08") is that day here, not midnight in London (still the 7th in America). */
const moment = (when: When) => new Date(typeof when === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(when) ? `${when}T12:00:00` : when);

/** Each way is made once: making it for every card was half the time a library of 500 took to open (2026-12-12). */
function written(as: Intl.DateTimeFormatOptions) {
	const format = new Intl.DateTimeFormat('en-US', as);
	return (when: When) => {
		const date = moment(when);
		return Number.isNaN(date.getTime()) ? '' : format.format(date);
	};
}

/** "Oct 8" */
export const shortDay = written({ month: 'short', day: 'numeric' });
/** "Oct 8, 2026" */
export const shortDate = written({ month: 'short', day: 'numeric', year: 'numeric' });
/** "October 8, 2026" */
export const fullDate = written({ month: 'long', day: 'numeric', year: 'numeric' });
/** "October" */
export const month = written({ month: 'long' });
/** "Oct" */
export const shortMonth = written({ month: 'short' });
/** "October 2026" */
export const monthYear = written({ month: 'long', year: 'numeric' });
/** "Thursday" */
export const weekday = written({ weekday: 'long' });
/** "Thu" */
export const shortWeekday = written({ weekday: 'short' });
/** "Thu, Oct 8" */
export const weekdayAndDay = written({ weekday: 'short', month: 'short', day: 'numeric' });
/** "9:41 PM" */
export const clock = written({ hour: 'numeric', minute: '2-digit' });
/** "Oct 8, 9:41 PM" */
export const dayAndTime = written({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "Oct 8, 2026, 9:41 PM" */
export const dateAndTime = written({ month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Whole days from one day to another ("2026-10-08"), by the calendar. */
export const daysBetween = (from: string, to: string) => Math.round((moment(to).getTime() - moment(from).getTime()) / 86_400_000);

/**
 * A release day said so it can't be read two ways (owner, 2026-12-11: a film out 6 days ago said
 * "Friday", and nobody could tell last Friday from next Friday). Dates are YYYY-MM-DD.
 *
 * Today, Yesterday, Tomorrow; "3 days ago" / "In 3 days" within the week; otherwise the date
 * ("Dec 4"), with the year when it isn't this year's.
 */
export function relativeDay(date: string, today: string): string {
	const n = daysBetween(today, date);
	if (Number.isNaN(n)) return '';
	if (n === 0) return 'Today';
	if (n === -1) return 'Yesterday';
	if (n === 1) return 'Tomorrow';
	if (n < 0 && n > -7) return `${-n} days ago`;
	if (n > 0 && n < 7) return `In ${n} days`;
	return date.slice(0, 4) === today.slice(0, 4) ? shortDay(date) : shortDate(date);
}
