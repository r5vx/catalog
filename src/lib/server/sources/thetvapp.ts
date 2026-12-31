/**
 * Live TV from TheTVApp: the games are links on its front page, each to a page with its player.
 * The big American leagues, and events with a page of their own ("hot", a title fight).
 */
import { sportOf, type LiveGame } from '$lib/live';
import { askSite, gameSite } from '../liveSite';
import { decodeText, pageText } from '../pageText';

const SITE = 'https://thetvapp.plus';

/** College sports as the other sites call them. */
const LEAGUES: Record<string, string> = { CFB: 'NCAAF', NCAA: 'NCAAB', 'NCAA Men': 'NCAAB', 'NCAA Women': 'NCAAW' };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "8:15 PM ET … Dec 24" as a moment, in the year that puts it closest to now; NaN when it isn't there. */
function startsAt(text: string): number {
	const [, hour, minute, half, month, day] = /(\d{1,2}):(\d{2})\s*([AP])M\s*E[SD]?T\s*([a-z]{3})[a-z]*\s+(\d{1,2})/i.exec(text) ?? [];
	const at = MONTHS.indexOf(month?.toLowerCase());
	if (at < 0) return NaN;
	const hours = (Number(hour) % 12) + (half.toUpperCase() === 'P' ? 12 : 0);
	const now = Date.now();
	const year = new Date(now).getUTCFullYear();
	const [there] = [year - 1, year, year + 1]
		.map((y) => Date.UTC(y, at, Number(day), hours, Number(minute)))
		.sort((a, b) => Math.abs(a - now) - Math.abs(b - now));
	// What New York's clocks show at that moment says how far they're from UTC (summer time or not).
	const clocks = Date.parse(`${new Date(there).toLocaleString('sv-SE', { timeZone: 'America/New_York' }).replace(' ', 'T')}Z`);
	return there + (there - clocks);
}

export const theTvApp = gameSite({
	name: 'TheTVApp',
	key: 'tvapp-schedule',
	from: 2_000_000,
	size: 1_000_000,
	async read(number, before) {
		const html = await (await askSite(SITE)).text();
		const games = new Map<string, LiveGame>();
		for (const [link, tag, inside] of html.matchAll(/<a\b([^>]*\bdata-status=[^>]*)>([\s\S]*?)<\/a>/gi)) {
			const said = (name: string) => {
				const attr = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
				return decodeText(attr?.[1] ?? attr?.[2] ?? '').trim();
			};
			const page = new URL(said('href'), SITE);
			const sport = said('data-sport');
			const name = page.pathname.split('/').filter(Boolean).at(-1);
			// "Tulane Green Wave vs Wyoming Cowboys CFB": the teams' whole names, and the league.
			const title = said('data-search').replace(new RegExp(`\\s*${sport.replace(/\W/g, '\\$&')}$`, 'i'), '') || pageText(/class="matchup"[^>]*>([\s\S]*?)<\/span>/i.exec(inside)?.[1] ?? '');
			if (!name || !title || !/(^|\.)thetvapp\.plus$/.test(page.hostname)) continue;
			const id = `tvapp-${name}`;
			const live = said('data-status') === 'live' || /●\s*LIVE/i.test(pageText(link));
			const start = startsAt(pageText(inside));
			if (!start && !live) continue;
			// One that's on may only say so: as the schedule had it before, else a guess.
			const known = before.find((game) => game.id === id);
			const league = LEAGUES[sport] ?? sport;
			games.set(id, {
				id,
				sport: sportOf(league) ?? sportOf(title) ?? 'other',
				league,
				title,
				start: start || (known?.start ?? Date.now()),
				channels: [{ id: number(page.pathname, page.href), name: 'TheTVApp' }],
				...(!start && (!known || known.guessed) && { guessed: true as const })
			});
		}
		if (!games.size) throw new Error('no games in the page');
		return { games: [...games.values()] };
	}
});
