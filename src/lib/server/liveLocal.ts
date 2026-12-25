/**
 * Which games are shown in the viewer's country (Where to watch): the owner, set to the USA, saw
 * Colombian soccer and Israeli basketball all over Live TV (2026-10-25). A game counts as local
 * when one of its channels is from that country (ESPN USA, CBS USA…), when its league is one of
 * the country's own (the NFL's games are mostly on "Event stream" and "NFL Sunday Ticket", which
 * say no country), when the country's own team plays, or when it's a pay-per-view, sold
 * everywhere. Live TV shows only local games unless "Other countries" is on, or it's a search.
 */
import { countriesOfLeague, isNationalTeam } from './liveCountries';
import { sidesOf } from './teamNames';
import type { LiveGame } from '$lib/live';

/**
 * Leagues and events that are a country's own though their names don't say so, as the sites write
 * them. (A league of the same name that says it's another country's isn't: "India - Super League".)
 */
const OWN: Record<string, RegExp> = {
	USA: /\b(nfl|nba|wnba|nhl|mlb|mls|nwsl|usl|pwhl|ncaa[a-z]*|cfb|college|high school|league one volleyball|lovb|major league|nascar|indycar|pga|lpga|tgl|ufc|wwe|aew|nxt|tna)\b/i,
	UK: /\b(epl|efl|fa cup|carabao|wsl|six nations|premiership|county championship|the hundred|bdo|pdc)\b|^(premier league|championship|league (one|two|cup))\b/i,
	Canada: /\b(cfl|nhl|mls|pwhl|ohl|whl|qmjhl|u sports)\b/i,
	Australia: /\b(afl|nrl|a-league|big bash|sheffield shield|super netball|nbl|national basketball league)\b/i,
	Ireland: /\b(gaa|hurling|urc|united rugby)\b/i
};

/** (Rugby league's Super League is England's; soccer has one in many countries.) */
const ownLeague = (game: LiveGame, home: string) =>
	OWN[home]?.test(game.league) || OWN[home]?.test(game.title) || (home === 'UK' && game.sport === 'rugby' && /^super league\b/i.test(game.league));

/** The games marked `local` (shown in `home`, a country name like "USA"); none marked without one. `from`: a channel's country. */
export function withLocal(games: LiveGame[], from: (channel: { id: number; name: string }) => string, home: string): LiveGame[] {
	if (!home) return games;
	return games.map((game) => {
		const countries = countriesOfLeague(game.league);
		const local =
			countries.includes(home) ||
			game.channels.some((c) => from(c) === home || /\bppv\b/i.test(c.name)) ||
			Boolean(!countries.length && ownLeague(game, home)) ||
			Boolean(sidesOf(game.title)?.some((side) => isNationalTeam(side, home)));
		return { ...game, local };
	});
}
