/**
 * Pictures for Live TV's games: both teams' logos and colors, from ESPN's public team lists
 * (no key; site.api.espn.com/apis/site/v2/sports/<sport>/<league>/teams). Someone who doesn't follow a sport can't
 * read the small print without glasses, and a wall of grey boxes was "boring" (2026-10-25).
 *
 * A game's league picks the list; the title's two sides ("A vs B") are matched to its teams by
 * name. College games of any sport use the schools' list (the same schools play volleyball and
 * soccer). Each list is kept a week, in the library too. A game whose teams aren't found keeps the
 * badges its site gave it (sources/ondemand.ts), or shows its sport's picture instead.
 */
import { atMost } from './atMost';
import { kept } from './kept';
import { countriesOfLeague } from './liveCountries';
import { withShowPictures } from './showArt';
import { plainTeam, sidesOf } from './teamNames';
import type { GameArt, LiveGame, TeamArt } from '$lib/live';

const DAY = 24 * 60 * 60 * 1000;

/** Every Division I school: the basketball ones first, then football's. */
const SCHOOLS = 'basketball/mens-college-basketball|football/college-football';

/**
 * League names → ESPN's list; the first match wins. With a country, only when the league names
 * no other one: "Bundesliga" is Germany's, "Austria - Bundesliga" isn't.
 */
const LEAGUES: [RegExp, string, string?][] = [
	[/^nfl\b/i, 'football/nfl'],
	[/college football|ncaaf|ncaa football/i, 'football/college-football'],
	[/^nba g.?league|^g.?league/i, 'basketball/nba-development'],
	[/^nba\b/i, 'basketball/nba'],
	[/^wnba\b/i, 'basketball/wnba'],
	[/women.*(college|ncaa)|(college|ncaa).*women|ncaaw/i, 'basketball/womens-college-basketball'],
	[/college basketball|ncaab|ncaa basketball/i, 'basketball/mens-college-basketball'],
	[/^nbl\b|national basketball league/i, 'basketball/nbl', 'Australia'],
	[/^nhl\b/i, 'hockey/nhl'],
	[/^pwhl\b/i, 'hockey/pwhl'],
	[/^mlb\b/i, 'baseball/mlb'],
	[/women'?s college soccer/i, 'soccer/usa.ncaa.w.1'],
	[/college|ncaa/i, SCHOOLS],
	[/scot.*championship/i, 'soccer/sco.2'],
	[/scotland|scottish|\bscot\b/i, 'soccer/sco.1'],
	[/women'?s super league|\bwsl\b/i, 'soccer/eng.w.1', 'UK'],
	[/premier league|\bepl\b/i, 'soccer/eng.1', 'UK'],
	[/championship/i, 'soccer/eng.2', 'UK'],
	[/league one/i, 'soccer/eng.3', 'UK'],
	[/league two/i, 'soccer/eng.4', 'UK'],
	[/\bfa cup/i, 'soccer/eng.fa', 'UK'],
	[/carabao|\befl cup|league cup/i, 'soccer/eng.league_cup', 'UK'],
	[/copa del rey/i, 'soccer/esp.copa_del_rey', 'Spain'],
	[/segunda/i, 'soccer/esp.2', 'Spain'],
	[/la ?liga|spain/i, 'soccer/esp.1', 'Spain'],
	[/coppa italia/i, 'soccer/ita.coppa_italia', 'Italy'],
	[/serie a\b/i, 'soccer/ita.1', 'Italy'],
	[/dfb.?pokal/i, 'soccer/ger.dfb_pokal', 'Germany'],
	[/bundesliga/i, 'soccer/ger.1', 'Germany'],
	[/coupe de france/i, 'soccer/fra.coupe_de_france', 'France'],
	[/ligue 1/i, 'soccer/fra.1', 'France'],
	[/primeira|portugal/i, 'soccer/por.1', 'Portugal'],
	[/eredivisie/i, 'soccer/ned.1'],
	[/belgi/i, 'soccer/bel.1'],
	[/greece|greek/i, 'soccer/gre.1'],
	[/denmark|superliga/i, 'soccer/den.1', 'Denmark'],
	[/liga mx|mexic/i, 'soccer/mex.1'],
	[/argentin/i, 'soccer/arg.1'],
	[/colombia/i, 'soccer/col.1'],
	[/chile/i, 'soccer/chi.1'],
	[/peru/i, 'soccer/per.1'],
	[/nwsl/i, 'soccer/usa.nwsl'],
	[/\bmls\b|major league soccer/i, 'soccer/usa.1'],
	[/brasil|brazil/i, 'soccer/bra.1'],
	[/turk|s[uü]per lig\b/i, 'soccer/tur.1'],
	[/champions league/i, 'soccer/uefa.champions'],
	[/conference league/i, 'soccer/uefa.europa.conf'],
	[/europa league/i, 'soccer/uefa.europa'],
	[/romania/i, 'soccer/rou.1'],
	[/cyprus/i, 'soccer/cyp.1'],
	[/austria/i, 'soccer/aut.1'],
	[/switzerland|swiss/i, 'soccer/sui.1'],
	[/saudi/i, 'soccer/ksa.1'],
	[/norway|eliteserien/i, 'soccer/nor.1'],
	[/israel/i, 'soccer/isr.1'],
	[/costa rica/i, 'soccer/crc.1']
];

/** ESPN's lists for a game, one after another, or [] when it has none: only of its own sport, or the schools'. */
export function listsFor(game: Pick<LiveGame, 'sport' | 'league'>): string[] {
	const from = countriesOfLeague(game.league);
	const list = LEAGUES.find(
		([league, path, country]) =>
			(path === SCHOOLS || path.startsWith(`${game.sport}/`)) && league.test(game.league) && (!country || !from.length || from.includes(country))
	)?.[1];
	return list?.split('|') ?? [];
}

/** Words in many clubs' names, never a team on their own ("Sporting" Braga isn't Sporting CP). */
const COMMON_WORDS = new Set(
	'sporting real united city state athletic atletico deportivo inter racing union olympique saint san santa new los las st universidad hapoel maccabi dynamo dinamo red blue royal'.split(' ')
);
const allCommon = (name: string) => name.split(' ').every((word) => COMMON_WORDS.has(word));

type Team = { names: string[]; nick: string; art: TeamArt };

type Espn = {
	team: {
		displayName?: string;
		shortDisplayName?: string;
		name?: string;
		location?: string;
		nickname?: string;
		abbreviation?: string;
		color?: string;
		logos?: { href: string; rel: string[] }[];
	};
};

async function askTeams(path: string): Promise<Team[] | null> {
	const resp = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/teams?limit=1000`, { signal: AbortSignal.timeout(10_000) });
	if (!resp.ok) return null;
	const teams = (((await resp.json())?.sports?.[0]?.leagues?.[0]?.teams ?? []) as Espn[]).flatMap(({ team }): Team[] => {
		const logos = team.logos ?? [];
		const logo = (logos.find((l) => l.rel.includes('dark') && !l.rel.includes('scoreboard')) ?? logos.find((l) => l.rel.includes('default')))?.href;
		if (!logo || !team.displayName) return [];
		const names = [team.displayName, team.shortDisplayName, team.name, team.location, team.nickname, team.location && team.name ? `${team.location} ${team.name}` : '']
			.map((name) => plainTeam(name ?? ''))
			.filter((name) => name.length >= 3 && !allCommon(name));
		// The short form ("PSG", "AZ") only ever as the whole side.
		if (team.abbreviation) names.push(`=${team.abbreviation.toLowerCase()}`);
		// The nickname ("Clippers"): it settles a city two teams share ("LA Clippers" vs the Lakers).
		const nick = team.name && team.name !== team.location ? plainTeam(team.name) : '';
		return [{ names: [...new Set(names)], nick: nick.length >= 4 && !allCommon(nick) ? nick : '', art: { name: team.displayName, logo, color: `#${(team.color || '444444').replace('#', '')}` } }];
	});
	return teams.length ? teams : null;
}

const lists = new Map<string, Promise<Team[]>>();

function teamsOf(path: string): Promise<Team[]> {
	let list = lists.get(path);
	if (!list) {
		list = kept(`espn-teams4:${path}`, 7 * 24, () => askTeams(path), undefined, { behind: 365 * 24 }).then((teams) => teams ?? []);
		lists.set(path, list);
		// Looked at again after a day (or after a minute if it came back empty).
		void list.then((teams) => setTimeout(() => lists.delete(path), teams.length ? DAY : 60_000).unref?.());
	}
	return list;
}

/** The team a side of the title names: the same name, else the longest of its names inside it (or it inside one). */
function findTeam(side: string, teams: Team[]): TeamArt | null {
	const wanted = plainTeam(side.replace(/\b(w|women|u\d{2})\b/gi, ''));
	if (wanted.length < 2) return null;
	const exact = teams.filter((t) => t.names.includes(wanted) || t.names.includes(`=${wanted}`));
	if (exact.length === 1) return exact[0].art;
	const byNick = teams.filter((t) => t.nick && ` ${wanted} `.includes(` ${t.nick} `));
	if (byNick.length === 1) return byNick[0].art;
	let best: TeamArt | null = null;
	let bestLength = 0;
	let tie = false;
	for (const team of teams) {
		for (const name of team.names) {
			if (name.length < 4 || name.startsWith('=')) continue;
			const inside = ` ${wanted} `.includes(` ${name} `) || ` ${name} `.includes(` ${wanted} `);
			if (!inside) continue;
			if (name.length > bestLength) {
				best = team.art;
				bestLength = name.length;
				tie = false;
			} else if (name.length === bestLength && best !== team.art) tie = true;
		}
	}
	return tie ? null : best;
}

/** A game's two teams, if its league has a list and both sides are found in it. */
async function artOf(game: LiveGame): Promise<GameArt | null> {
	const sides = sidesOf(game.title);
	if (!sides) return null;
	for (const path of listsFor(game)) {
		const teams = await teamsOf(path);
		const a = findTeam(sides[0], teams);
		const b = findTeam(sides[1], teams);
		// (`league` is where its score comes from: a volleyball game's isn't in the basketball schools'.)
		if (a && b && a.logo !== b.logo) return { teams: [a, b], ...(path.startsWith(`${game.sport}/`) && { league: path }) };
	}
	return null;
}

/**
 * The games (and TV shows) with their pictures added where found. Waits at most `waitMs` for lists not yet
 * known (the first time a league comes up), so Live TV isn't held up; the next ask has them.
 */
export async function withArt(games: LiveGame[], waitMs = 4000): Promise<LiveGame[]> {
	// (Each game's as it's found: one league that takes long doesn't keep the others'.)
	const arts = games.map((game) => game.art);
	const [, withShows] = await Promise.all([
		atMost(waitMs, Promise.all(games.map(async (game, i) => {
			arts[i] = (game.sport !== 'tv' && (await artOf(game).catch(() => null))) || game.art;
		}))),
		// TV shows have no teams: their own pictures (showArt.ts).
		withShowPictures(games, waitMs)
	]);
	return withShows.map((game, i) => (arts[i] ? { ...game, art: arts[i] } : game));
}
