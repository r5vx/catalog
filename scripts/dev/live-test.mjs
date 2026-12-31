/**
 * Live TV: the same game on several sites as one, where channels and leagues are from, the pictures' and
 * scores' lists, schedules and links that are kept, and the playlist the player gets. Every site is a stand-in:
 *   node scripts/dev/live-test.mjs
 */
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadTs } from './load-ts.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const realNow = Date.now;
/** What the clock says (the schedules are read against it). */
const clockAt = (iso) => (Date.now = iso ? () => Date.parse(iso) : realNow);
const soon = (ms = 0) => new Promise((done) => setTimeout(done, ms));
// (Node would stop while all that's left to wait for is one of Catalog's own time limits.)
const awake = setInterval(() => {}, 1000);

/** What each address answers: [part of it, the answer or a function of the address and headers]. Anything else fails. */
let answers = [];
let asked = [];
globalThis.fetch = async (address, options = {}) => {
	const url = String(address);
	asked.push(url);
	const [, answer] = answers.find(([part]) => url.includes(part)) ?? [];
	if (answer === undefined) throw new Error(`nothing answers ${url}`);
	const said = typeof answer === 'function' ? await answer(url, options) : answer;
	const response = said instanceof Response ? said : typeof said === 'string' ? new Response(said) : Response.json(said);
	Object.defineProperty(response, 'url', { value: url });
	return response;
};
const times = (part) => asked.filter((url) => url.includes(part)).length;

/** The library's kept answers and saved rows, in memory. */
function library(kept = {}) {
	const store = new Map(Object.entries(kept));
	const rows = [];
	return {
		store, rows,
		getOrderCache: (key) => store.get(key) ?? null,
		saveOrderCache: (key, value, at) => store.set(key, { value, at }),
		orderCacheSince: (start, since) => [...store].filter(([key, { at }]) => key.startsWith(start) && at >= since).map(([key, one]) => ({ key, ...one })),
		liveSavedList: () => rows,
		saveLive: (kind, key, name, data = null) => rows.push({ kind, key, name, data }),
		unsaveLive: (kind, key) => { const at = rows.findIndex((r) => r.kind === kind && r.key === key); if (at >= 0) rows.splice(at, 1); }
	};
}

/** Live TV's files, on a library of their own. `capture`: what the hidden page finds. */
function liveTv({ db = library(), capture = async () => null, region = 'US', sites } = {}) {
	const live = loadTs('src/lib/live.ts', { './dates': { clock: String, shortWeekday: String, weekdayAndDay: String } });
	const teamNames = loadTs('src/lib/server/teamNames.ts');
	const atMost = loadTs('src/lib/server/atMost.ts');
	const same = loadTs('src/lib/server/sameGame.ts', { '$lib/live': live, './teamNames': teamNames });
	const countries = loadTs('src/lib/server/liveCountries.ts', { './teamNames': teamNames });
	const pageText = loadTs('src/lib/server/pageText.ts');
	const fetching = { electronLiveCapture: capture, electronFetch: async () => null };
	const site = loadTs('src/lib/server/liveSite.ts', { './atMost': atMost, './electron-fetch': fetching, './db/queries': db, '$lib/live': live });
	const kept = loadTs('src/lib/server/kept.ts', { './db/queries': db });
	const picks = loadTs('src/lib/server/liveChannelPicks.ts', { './db/queries': db, '$lib/live': live });
	const local = loadTs('src/lib/server/liveLocal.ts', { './liveCountries': countries, './teamNames': teamNames });
	const scores = loadTs('src/lib/server/liveScores.ts', { './atMost': atMost });
	const art = loadTs('src/lib/server/teamArt.ts', { './atMost': atMost, './kept': kept, './liveCountries': countries, './teamNames': teamNames, './showArt': { withShowPictures: async (games) => games } });
	const tries = loadTs('src/lib/server/liveTries.ts', { './db/queries': db });
	const known = { '$lib/live': live, '../liveSite': site, '../liveCountries': countries, '../pageText': pageText, '../atMost': atMost, '../kept': kept, '../electron-fetch': fetching, '../db/queries': db, 'node:crypto': crypto };
	const source = (name) => loadTs(`src/lib/server/sources/${name}.ts`, known);
	const six = sites ?? { ...source('cdnlivetv'), ...source('daddylive'), ...source('ondemand'), ...source('streamfree'), ...source('thetvapp'), ...source('tdtchannels') };
	const games = loadTs('src/lib/server/liveGames.ts', {
		'./db/queries': db, './liveCountries': countries, './liveChannelPicks': picks, './liveLocal': local, './liveScores': scores, './liveTries': tries,
		'./metadata/providers': { watchRegion: () => region }, './sameGame': same, './teamArt': art, '$lib/live': live,
		'./sources/cdnlivetv': six, './sources/daddylive': six, './sources/ondemand': six, './sources/streamfree': six, './sources/thetvapp': six, './sources/tdtchannels': six
	});
	return { db, live, teamNames, same, countries, pageText, site, picks, local, scores, art, tries, sites: six, games };
}

let id = 0;
const game = (title, start, more = {}) => ({ id: `g${++id}`, sport: 'soccer', league: '', title, start: Date.parse(start), channels: [{ id: ++id, name: `Channel ${id}` }], ...more });
const at = (time) => `2026-12-23T${time}:00Z`;

const tv = liveTv();

/* ------------------------------------------------ The same game on two sites */
{
	clockAt(at('08:30'));
	const one = (a, b, league = {}) => {
		const [first, second] = [a, b].map(([title, time, more]) => tv.same.compared(game(title, at(time), { ...league, ...more })));
		return tv.same.sameGame(first, second, Date.now());
	};
	const basketball = { sport: 'basketball' };
	for (const [a, b, more] of [
		[['RSB Berkane vs Widad Témara', '16:00'], ['RS Berkane vs Widad Temara', '16:00']],
		[['KK Sencur vs KK Borac Banja Luka', '17:00'], ['KK Šenčur vs KK Borac Banja Luka', '17:00'], basketball],
		[['Al Hussein vs Shabab Al Ordon', '16:00'], ['Al-Hussein Irbid vs Shabab Al-Ordon', '16:00']],
		[['Siauliai vs Turk Telekom', '16:30'], ['BC Šiauliai vs Türk Telekom BK', '16:30'], basketball],
		[['Tofas vs Basket Napoli', '17:00'], ['Tofaş SK vs Napoli Basket', '17:00'], basketball],
		[['Rigas Zelli vs Hapoel M. Jerusalem', '17:00'], ['Rīgas Zeļļi vs Hapoel Jerusalem BC', '17:00'], basketball],
		[['Paris SG vs Nimes', '19:00'], ['Paris Saint-Germain Handball vs USAM Nîmes Gard', '19:00'], { sport: 'other' }],
		[['Arbroath vs Inverness CT', '19:30'], ['Arbroath vs Inverness Caledonian Thistle', '19:30']],
		[['Louisiana-Lafayette vs Jacksonville State', '19:00'], ["Louisiana Ragin' Cajuns vs Jacksonville State Gamecocks", '19:00'], { sport: 'football' }],
		[['UT San Antonio vs Air Force', '22:30'], ['Air Force Falcons vs UTSA Roadrunners', '22:30'], { sport: 'football' }],
		[['UT San Antonio vs Air Force', '22:30'], ['Air Force vs UTSA', '22:30'], { sport: 'football' }],
		[["Seton Hall vs St. John's N.Y.", '20:00'], ["Seton Hall Pirates vs St. John's Red Storm", '20:00'], basketball],
		[['CD Bidasoa Irun vs Atletico Valladolid', '18:00'], ['CD Bidasoa vs BM Atlético Valladolid', '17:00'], { sport: 'other' }],
		[['Al Masry vs El Gouna', '15:00'], ['Al Masry vs El Gounah', '15:00']],
		[['Olimpia Milano vs Paris', '19:30'], ['Milan vs Paris', '19:30'], basketball],
		[['AEW Wednesday Night Dynamite', '21:00'], ['All Elite Wrestling (AEW): Dynamite', '21:00'], { sport: 'fighting' }],
		[['NFL RedZone', '18:00'], ['RedZone', '18:00'], { sport: 'football' }]
	]) assert.notEqual(one(a, b, more), null, `one game: ${a[0]} = ${b[0]}`);
	for (const [a, b, more] of [
		[['Galatasaray vs Cibona', '17:00', basketball], ['Galatasaray vs 1984 Muşspor', '17:30']],
		[['PAOK vs Larissa', '17:00'], ['Ulm vs PAOK', '18:00', basketball]],
		[['Slalom', '16:30'], ['Slalom', '19:30'], { sport: 'other' }],
		[['NFL Network', '08:30', { sport: 'football' }], ['NHL Network', '08:30', { sport: 'hockey' }]],
		[['Galatasaray W vs Fenerbahce W', '17:00'], ['Galatasaray vs Fenerbahce', '17:00']],
		[['France U20 vs Spain U20', '17:00'], ['France vs Spain', '17:00']],
		[['Tondela vs Benfica II', '20:00'], ['Tondela vs Benfica', '20:00']],
		[['Santa Clara vs Oregon State', '23:00'], ['Stanford vs Oregon State', '23:00'], basketball],
		[['Boston Red Sox vs New York Yankees', '17:00'], ['Boston Red Sox vs New York Yankees', '23:00'], { sport: 'baseball' }],
		[['UFC Fight Night', '20:00'], ['Boxing Night', '20:00'], { sport: 'fighting' }],
		[['TBD vs Arsenal', '17:00'], ['TBD vs Chelsea', '17:00']]
	]) assert.equal(one(a, b, more), null, `two games: ${a[0]} / ${b[0]}`);
	// (A site that only says "live": the other's has to be on now.)
	assert.equal(one(['Lakers vs Suns', '08:29', { guessed: true }], ['Los Angeles Lakers vs Phoenix Suns', '07:00'], basketball), 0);
	assert.equal(one(['Lakers vs Suns', '08:29', { guessed: true }], ['Los Angeles Lakers vs Phoenix Suns', '09:30'], basketball), null);
}
{
	clockAt(at('19:30'));
	const badges = { teams: [{ name: 'A', logo: 'a', color: '' }, { name: 'B', logo: 'b', color: '' }] };
	const [together, other, ...rest] = tv.games.joinGames([
		{ site: 'DaddyLive', games: [
			game('Dubai vs Panathinaikos', at('16:00'), { id: 'dl-1', sport: 'basketball', league: 'Euroleague', channels: [{ id: 5, name: 'TNT Sports 2 UK' }] }),
			game('Dubai vs Panathinaikos', at('16:00'), { id: 'dl-2', sport: 'basketball', league: 'Euroleague, second feed' })
		] },
		{ site: 'cdnlivetv', games: [game('Dubai vs Panathinaikos', at('16:00'), { channels: [] })] },
		{ site: 'TheTVApp', games: [game('Panathinaikos vs Dubai Basketball', at('19:20'), { id: 'tvapp-1', sport: 'basketball', guessed: true })] },
		{ site: 'OnDemand', games: [game('Dubai vs Panathinaikos', at('16:05'), { id: 'od-1', sport: 'basketball', art: badges, channels: [{ id: 4_000_001, name: 'TNT Sports 2 UK' }, { id: 4_000_002, name: 'OnDemand' }] })] }
	], Date.now());
	assert.deepEqual(together.also, ['od-1'], 'the site that knows the start is joined to the game that starts then');
	assert.deepEqual(together.channels.map((c) => c.name), ['TNT Sports 2 UK', 'TNT Sports 2 UK (OnDemand)', 'OnDemand']);
	assert.equal(together.start, Date.parse(at('16:00')));
	assert.equal(together.art, badges);
	assert.equal(other.id, 'dl-2', 'two on one site stay two');
	assert.deepEqual(rest.map((g) => g.id), ['tvapp-1'], 'one that ended long ago isn\'t the one that is on now');
	const [late] = tv.games.joinGames([
		{ site: 'TheTVApp', games: [game('Lakers vs Suns', at('19:29'), { id: 'tvapp-2', sport: 'basketball', guessed: true })] },
		{ site: 'OnDemand', games: [game('Phoenix Suns vs Los Angeles Lakers', at('18:00'), { id: 'od-2', sport: 'basketball' })] }
	], Date.now());
	assert.deepEqual([late.id, late.start, late.guessed, late.also], ['tvapp-2', Date.parse(at('18:00')), undefined, ['od-2']], 'the site that knows says when it started');
	assert.ok(tv.live.goesBy(late, 'od-2') && !tv.live.goesBy(late, 'od-1'));
	console.log('One game, however each site writes it: put together, and never two games as one.');
}

/* ------------------------------------------------ Where channels and leagues are from */
{
	const { countryOf, countriesOfLeague, countryForRegion } = tv.countries;
	for (const [name, country] of [
		['ESPN USA', 'USA'], ['USA Network', 'USA'], ['Fox News', 'USA'], ['HGTV', 'USA'], ['Tennis Channel', 'USA'], ['SportsNet New York (SNY)', 'USA'], ['SportsNet Pittsburgh', 'USA'],
		['Sportsnet Ontario', 'Canada'], ['TSN1', 'Canada'], ['Sky Sports Main Event', 'UK'], ['Sky Sports F1 DE', 'Germany'], ['Sky Sport 1 NZ', 'New Zealand'], ['TNT Sports 1 UK', 'UK'],
		['beIN SPORTS Australia 1', 'Australia'], ['beIN SPORTS 1 Turkey', 'Turkey'], ['Arena Sport 1 Croatia', 'Croatia'], ['Server 1', ''], ['NBA League Pass', 'USA']
	]) assert.equal(countryOf(name), country, name);
	assert.deepEqual([countryForRegion('US'), countryForRegion('GB'), countryForRegion('EG'), countryForRegion('')], ['USA', 'UK', 'Arabic', '']);
	assert.deepEqual([countriesOfLeague('Greece - Super League'), countriesOfLeague('Egyptian Premier League'), countriesOfLeague('NBA')], [['Greece'], ['Arabic'], []]);
	const local = (home, title, league, sport, channel = 'Server 1') => tv.local.withLocal([game(title, at('20:00'), { league, sport, channels: [{ id: 9, name: channel }] })], (c) => countryOf(c.name), home)[0].local;
	for (const [home, ...rest] of [
		['USA', 'Boise State vs New Mexico', 'NCAAB', 'basketball'], ['USA', 'Air Force vs UTSA', 'NCAAF', 'football'], ['USA', 'Ottawa Charge vs Detroit Clutch', 'PWHL', 'hockey'],
		['USA', 'Jake Paul vs Cédric Doumbé', 'Boxing', 'fighting', 'DAZN PPV'], ['USA', 'Mexico vs USA', 'Friendly', 'soccer'],
		['UK', 'Arsenal vs Chelsea', 'Premier League', 'soccer'], ['UK', 'Arsenal vs Chelsea', 'England - Premier League', 'soccer'], ['UK', 'Wigan vs Leeds', 'Super League', 'rugby'], ['UK', 'World Darts Championship', 'Darts', 'darts', 'Sky Sports+ UK'],
		['Canada', 'Toronto vs Montreal', 'NHL', 'hockey'], ['Australia', 'Perth Wildcats vs Adelaide 36ers', 'National Basketball League', 'basketball'], ['Germany', 'Ulm vs Bonn', 'German BBL', 'basketball']
	]) assert.equal(local(home, ...rest), true, `${home} shows ${rest.join(', ')}`);
	for (const [home, ...rest] of [
		['UK', 'Persib vs Bhayangkara', 'Indonesia - Super League', 'soccer'], ['UK', 'Smouha vs Pyramids', 'Egyptian Premier League', 'soccer'], ['UK', 'Aris vs Volos', 'Super League', 'soccer'],
		['USA', 'Dubai vs Panathinaikos', 'Euroleague', 'basketball', 'M+ Baloncesto Spain'], ['UK', 'Boise State vs New Mexico', 'NCAAB', 'basketball'], ['USA', 'Persib vs Bhayangkara', 'Indonesia - Super League', 'soccer']
	]) assert.equal(local(home, ...rest), false, `${home} doesn't show ${rest.join(', ')}`);
	for (const [text, sport] of [['NCAAB', 'basketball'], ['NCAAF', 'football'], ['CFB', 'football'], ['Handball-Bundesliga', 'other'], ['Australian Football', 'rugby'], ['Premier League', 'soccer'], ['NCAAW', 'basketball'], ['UEFA Europa Conference League', 'soccer'], ['EPL', 'soccer']])
		assert.equal(tv.live.sportOf(text), sport, text);
	console.log('Channels and leagues by country: American college games show in the USA, Egypt\'s league isn\'t British.');
}

/* ------------------------------------------------ Pictures and scores */
{
	clockAt(at('20:30'));
	const teams = (...names) => ({ sports: [{ leagues: [{ teams: names.map((name) => ({ team: { displayName: name, color: '112233', logos: [{ href: `https://espn/${name}.png`, rel: ['default'] }] } })) }] }] });
	const event = (home, away, date, state, scores = ['0', '0']) => ({ date, competitions: [{ status: { type: { state, shortDetail: state } }, competitors: [{ team: { displayName: home }, score: scores[0] }, { team: { displayName: away }, score: scores[1] }] }] });
	let slow = null;
	let board = { events: [
		event('Boston Red Sox', 'New York Yankees', at('00:05'), 'post', ['9', '1']), event('Boston Red Sox', 'New York Yankees', at('17:05'), 'post', ['2', '3']), event('Boston Red Sox', 'New York Yankees', at('20:10'), 'in', ['1', '0'])
	] };
	answers = [
		['soccer/ger.1/teams', teams('Bayern Munich', 'Salzburg')], ['soccer/aut.1/teams', teams('Salzburg', 'Sturm Graz')], ['mens-college-basketball/teams', teams('Nebraska Cornhuskers', 'Texas Longhorns')],
		['baseball/mlb/teams', teams('Boston Red Sox', 'New York Yankees')], ['baseball/mlb/scoreboard', () => board], ['hockey/nhl/teams', () => new Promise((done) => (slow = done))]
	];
	asked = [];
	const badges = { teams: [{ name: 'Oslo', logo: 'o', color: '' }, { name: 'Bergen', logo: 'b', color: '' }] };
	const listed = [
		game('Salzburg vs Sturm Graz', at('20:00'), { league: 'Austria - Bundesliga' }),
		game('Bayern Munich vs Salzburg', at('20:00'), { league: 'Bundesliga' }),
		game('Nebraska vs Texas', at('20:00'), { league: 'NCAA Volleyball', sport: 'olympics' }),
		game('Boston Red Sox vs New York Yankees', at('17:00'), { league: 'MLB', sport: 'baseball' }),
		game('New York Yankees vs Boston Red Sox', at('20:10'), { league: 'MLB', sport: 'baseball' }),
		game('Yankees vs Red Sox', at('20:29'), { league: 'MLB', sport: 'baseball', guessed: true }),
		game('Bruins vs Rangers', at('20:00'), { league: 'NHL', sport: 'hockey', art: badges }),
		game('Oslo vs Bergen', at('20:00'), { league: 'Division 3', art: badges })
	];
	const drawn = await tv.art.withArt(listed, 150);
	assert.equal(drawn[0].art?.league, 'soccer/aut.1', "Austria's Bundesliga has Austria's teams");
	assert.equal(drawn[1].art?.league, 'soccer/ger.1');
	assert.deepEqual([drawn[2].art?.teams.map((t) => t.name), drawn[2].art?.league], [['Nebraska Cornhuskers', 'Texas Longhorns'], undefined], "a volleyball game has the schools' logos but not their basketball scores");
	assert.equal(drawn[6].art, badges, 'a list that takes long keeps nobody else waiting, and the site\'s own badges stay');
	assert.equal(drawn[7].art, badges);
	slow(teams('Boston Bruins', 'New York Rangers'));
	const scored = await tv.scores.withScores(drawn, 500);
	assert.deepEqual(scored.slice(3, 6).map((g) => g.score && `${g.score.a}-${g.score.b} ${g.score.state}`), ['2-3 post', '0-1 in', '0-1 in'], 'both games of a day, each with its own score');
	const games = board;
	board = { events: [event('Boston Red Sox', 'New York Yankees', at('00:05'), 'post', ['9', '1'])] };
	assert.equal((await liveTv().scores.withScores([drawn[4]], 500))[0].score, undefined, "last night's final isn't today's score");
	board = games;
	clockAt(at('20:32'));
	board = new Response('', { status: 503 });
	assert.equal((await tv.scores.withScores([drawn[4]], 500))[0].score?.state, 'in');
	await soon();
	assert.equal((await tv.scores.withScores([drawn[4]], 500))[0].score?.state, 'in', 'the last score stays when ESPN doesn\'t answer');
	assert.equal(tv.live.timeGroup(scored[3], Date.now()), 'Just ended');
	assert.equal(tv.live.timeGroup(scored[4], Date.now() + 12 * HOUR), 'On now', 'overtime is on for as long as the score says so');
	console.log('Pictures from the right country\'s list, and the score of the right game.');
}

/* ------------------------------------------------ Schedules and links */
{
	clockAt();
	const db = library();
	const { KeptSchedule, LiveLinks, capturedLink } = liveTv({ db }).site;
	const now = Date.now();
	const soccer = (title, hoursAgo) => ({ id: title, sport: 'soccer', league: '', title, start: now - hoursAgo * HOUR, channels: [{ id: 7, name: 'x' }] });
	let reads = 0;
	const answer = { games: [soccer('On', 1), soccer('Overtime', 3), soccer('Over', 4), soccer('Next week', -100)], pages: [[7, 'https://page/7']], channels: [{ id: 8, name: 'Always', country: '' }] };
	const read = async () => (reads++, await soon(20), answer);
	const schedule = new KeptSchedule('test-schedule', read);
	const [first, second] = await Promise.all([schedule.games(), schedule.games()]);
	assert.equal(reads, 1, 'asked once for everyone');
	assert.deepEqual([first.map((g) => g.title), first], [['Overtime', 'On'], second], 'a game past its usual end stays a while, for its score to say whether it\'s over');
	assert.deepEqual([schedule.lists(7), schedule.lists(8), schedule.lists(9)], [true, true, false]);
	db.store.get('test-schedule').at -= HOUR;
	const later = new KeptSchedule('test-schedule', async () => { throw new Error('down'); });
	assert.equal((await later.games()).length, 2, 'the kept one is there at once after a start, and when the site is down');
	assert.equal(await later.page(7), 'https://page/7');
	await soon(5);
	assert.match(later.trouble, /^schedule: down \(/);
	db.store.set('old-schedule', { value: [soccer('Before', 0)], at: now });
	assert.equal((await new KeptSchedule('old-schedule', read).games())[0].title, 'Before', 'one kept by an earlier version is read too');

	let looks = 0;
	let link = { url: 'https://live/1.m3u8', headers: {}, until: Date.now() + 2 * MINUTE };
	const links = new LiveLinks(async () => (looks++, await soon(10), link));
	const both = await Promise.all([links.get(1), links.get(1)]);
	assert.deepEqual([looks, both[0], both[1]], [1, link, link], 'one look for everyone watching');
	link = { ...link, until: Date.now() + 30_000 };
	await links.get(1, true);
	assert.equal(looks, 2);
	assert.equal(await links.get(1), link);
	assert.equal(looks, 3, 'renewed behind shortly before it runs out');
	await soon(20);
	const none = new LiveLinks(async () => (looks++, null));
	looks = 0;
	assert.deepEqual([await none.get(2), await none.get(2), looks], [null, null, 1], 'a channel that wasn\'t found isn\'t looked for again at once');
	none.forget(2);
	await none.get(2);
	assert.equal(looks, 2);
	assert.equal(capturedLink({ url: `https://live/x.m3u8?t=${Math.floor(now / 1000) + 600}` }).until, (Math.floor(now / 1000) + 600) * 1000);
	console.log('Schedules and links: asked once for everyone, kept, and never lost when a site is down.');
}

/* ------------------------------------------------ The six sites' pages and answers */
{
	const link = (attributes, matchup, time, day) => `<a class="game" ${attributes}> <span class="matchup">${matchup}</span> <span> <span class="badge-time">${time}</span> <small class="d-block">${day}</small></span></a>`;
	const readers = (moment) => {
		clockAt(moment);
		return liveTv();
	};
	answers = [['thetvapp.plus', `<html>
		${link('data-sport="CFB" data-status="soon" data-search="Tulane Green Wave vs Wyoming Cowboys CFB" href="https://new.thetvapp.plus/tv-live/cfb/tulane/9686991608"', 'Tulane vs Wyoming', '2:30 PM ET', 'Dec 24')}
		${link('data-sport="NCAA Men" data-status="live" data-search="New Mexico Lobos vs Boise State Broncos NCAA Men" href="/tv-live/ncaa/boise/1"', 'x', '● LIVE', '')}
		${link('data-sport="Boxing" data-status="hot" data-search="" href="/hot/paul-doumbe"', 'Jake Paul vs C&eacute;dric Doumb&#233;', '8:00 PM ET', 'Jan 2')}
		${link('data-sport="NFL" data-status="soon" data-search="Elsewhere" href="https://ads.example/x"', 'x', '1:00 PM ET', 'Dec 24')}
	</html>`]];
	const app = readers('2026-12-23T23:00:00Z').sites.theTvApp;
	const [men, tulane] = await app.games();
	assert.deepEqual([tulane.title, tulane.league, tulane.sport, new Date(tulane.start).toISOString()], ['Tulane Green Wave vs Wyoming Cowboys', 'NCAAF', 'football', '2026-12-24T19:30:00.000Z']);
	assert.deepEqual([men.title, men.league, men.sport, men.guessed], ['New Mexico Lobos vs Boise State Broncos', 'NCAAB', 'basketball', true]);
	assert.ok(tulane.channels[0].id >= 2_000_000 && tulane.channels[0].id < 3_000_000 && app.has(tulane.channels[0].id));
	const newYear = await readers('2026-12-31T23:00:00Z').sites.theTvApp.games();
	const fight = newYear.find((g) => g.sport === 'fighting');
	assert.equal(fight, undefined, '(two days ahead)');
	const january = (await readers('2027-01-02T15:00:00Z').sites.theTvApp.games()).find((g) => g.sport === 'fighting');
	assert.deepEqual([january.title, new Date(january.start).toISOString()], ['Jake Paul vs Cédric Doumbé', '2027-01-03T01:00:00.000Z'], 'New York time, in the year nearest to now');
	answers = [['thetvapp.plus', link('data-sport="NBA" data-status="soon" data-search="A vs B NBA" href="/x/1"', 'A vs B', '7:00 PM ET', 'Mar 5') + link('data-sport="NBA" data-status="soon" data-search="C vs D NBA" href="/x/2"', 'C vs D', '7:00 PM ET', 'Mar 16')]];
	assert.equal(new Date((await readers('2027-03-05T20:00:00Z').sites.theTvApp.games())[0].start).toISOString(), '2027-03-06T00:00:00.000Z', 'winter time in early March');
	assert.equal(new Date((await readers('2027-03-16T20:00:00Z').sites.theTvApp.games())[0].start).toISOString(), '2027-03-16T23:00:00.000Z', 'summer time after it');

	clockAt(at('18:00'));
	const seconds = (time) => Date.parse(at(time)) / 1000;
	const badge = (name) => ({ name, badge: `https://pictures/${name}.png` });
	answers = [
		['/papi/api/streams', { streams: [
			{ category: '24/7', streams: [{ id: 'nfl', name: 'NFL Network', starts_at: seconds('10:00'), always_live: 1, league: 'American Football', sources: [{ id: '1', name: 'Server 1', embed: '/embed/nfl/1' }, { id: '2', name: 'NFL RedZone', embed: '/embed/nfl/2' }] }] },
			{ category: 'football', streams: [
				{ id: 'x1', name: 'Oslo vs Bergen', starts_at: seconds('18:30'), league: 'Norwegian Cup', teams: { home: badge('Oslo'), away: badge('Bergen') }, sources: [{ id: 'a', name: 'Server 1', embed: '/embed/x1/a' }, { id: 'b', name: 'Server 2 SD', embed: '/embed/x1/b' }, { id: 'c', name: 'TNT Sports 2 UK', embed: '/embed/x1/c' }] },
				{ id: 'x2', name: 'No sources', starts_at: seconds('18:30'), sources: [] }
			] }
		] }],
		['events/sports', { 'cdn-live-tv': { NBA: [
			{ gameID: '1', homeTeam: 'Lakers', awayTeam: 'Suns', event: '', tournament: 'NBA', start: '2026-12-23 19:00', channels: [{ channel_name: 'ESPN', url: 'https://cdnlivetv.tv/p/espn' }] },
			{ gameID: '2', homeTeam: 'Heat', awayTeam: 'Bulls', start: '2026-12-23 19:00', channels: [] },
			{ gameID: '3', homeTeam: 'Jazz', awayTeam: 'Nets', status: 'CANC', start: '2026-12-23 19:00', channels: [{ channel_name: 'ESPN', url: 'https://cdnlivetv.tv/p/espn' }] }
		] } }],
		['strmfree.pk/streams', { streams: { basketball: [{ name: 'Heat vs Bulls', stream_key: 'heat-bulls', match_timestamp: seconds('19:00'), league: 'NBA' }, { name: 'Elsewhere', stream_key: 'e', match_timestamp: seconds('19:00'), is_external: true }] } }],
		['strmfree.pk/api/v1/sources/heat-bulls', { sources: [{ url: '/player/old' }, { url: '/player/live', live: true }] }]
	];
	const pages = [];
	const { sites } = liveTv({ capture: async (page, referrer) => (pages.push([page, referrer]), { url: 'https://cdn/live.m3u8', headers: { Referer: 'https://player/' } }) });
	const [norway] = await sites.onDemand.games();
	assert.deepEqual([(await sites.onDemand.games()).length, norway.title, norway.sport, norway.channels.map((c) => c.name)], [1, 'Oslo vs Bergen', 'soccer', ['OnDemand', 'OnDemand 2 SD', 'TNT Sports 2 UK']]);
	assert.deepEqual(norway.art.teams.map((t) => t.logo), ['https://pictures/Oslo.png', 'https://pictures/Bergen.png']);
	assert.deepEqual((await sites.onDemand.channels()).map(({ name, sport, country }) => [name, sport, country]), [['NFL Network (OnDemand)', 'football', 'USA'], ['NFL RedZone (OnDemand)', 'football', 'USA']], 'what is always on is a channel, not a game');
	const [lakers, ...others] = await sites.cdnLiveTv.games();
	assert.deepEqual([lakers.title, lakers.channels.length, others.length], ['Lakers vs Suns', 1, 0], 'games nobody can watch are left out');
	const [heat] = await sites.streamFree.games();
	const link1 = await sites.streamFree.link(heat.channels[0].id);
	const link2 = await sites.onDemand.link(norway.channels[2].id);
	assert.deepEqual(pages, [['https://strmfree.pk/player/live', 'https://strmfree.pk/'], ['https://ondemand.st/embed/x1/c', 'https://ondemand.st/']]);
	assert.equal(link1.headers.Referer, 'https://player/');
	assert.deepEqual(Object.keys(link2.pieces), ['User-Agent']);
	console.log("The sites' own pages: titles, leagues, starting times, badges and channels as they should be.");
}
{
	clockAt('2026-12-23T12:00:00Z');
	const event = (time, title, ...channels) => `<div data-time="${time}"> <span class="schedule__eventTitle">${title}</span><div class="schedule__channels">${channels.map(([number, name]) => `<a href="/watch.php?id=${number}" title="x">${name}</a>`).join('')}</div>`;
	const category = (name, ...events) => `<div class="schedule__catHeader"><div class="card__meta">${name}</div></div>${events.join('')}`;
	const listing = { page: `<div id="schedule"><div class="schedule__dayTitle">Wednesday 23rd Dec 2026 - Schedule Time UK GMT</div>
		${category('Soccer ⚽', event('18:00', 'Spain - LaLiga : Barcelona vs Real Madrid', [51, 'ESPN USA'], [52, 'ESPN USA'], [51, 'ESPN USA']), event('02:00', 'Friendly : A vs B', [60, 'Event SD Stream']))}
		${category('NBA', event('00:30', 'NBA : Utah Jazz vs St. John&amp;#039;s', [70, 'NBA 🇺🇸']))}
		${category('TV Shows 📺', event('20:00', '🏈 Monday Night Countdown', [51, 'ESPN USA']))}
		${category('Upcoming Events', event('10:00', 'Grand Prix of Malaysia (MotoGP) | Sepang, Malaysia | 24 December 2026', [80, 'TNT Sports 2 UK']), event('10:00', 'Chess Cup | 1 December – 30 December 2026', [81, 'x']))}
	</div>` };
	answers = [['/24-7-channels.php', '<a href="/watch.php?id=51"><div class="card__title">ABC USA</div></a><a href="/watch.php?id=9"><div class="card__title">Sky Sports F1 UK</div></a>'], ['thedaddy.li', () => listing.page]];
	const { daddyLive } = liveTv().sites;
	const games = await daddyLive.games();
	const said = games.map((g) => [new Date(g.start).toISOString().slice(5, 16), g.sport, g.league, g.title, g.channels.map((c) => c.name).join(', ')]);
	assert.deepEqual(said, [
		['12-23T18:00', 'soccer', 'Spain - LaLiga', 'Barcelona vs Real Madrid', 'ESPN USA, ESPN USA 2'],
		['12-23T20:00', 'tv', '', 'Monday Night Countdown', 'ESPN USA'],
		['12-24T00:30', 'basketball', 'NBA', "Utah Jazz vs St. John's", 'NBA'],
		['12-24T02:00', 'soccer', 'Friendly', 'A vs B', 'Event stream'],
		['12-24T10:00', 'motorsport', '', 'Grand Prix of Malaysia (MotoGP)', 'TNT Sports 2 UK']
	]);
	assert.deepEqual(await daddyLive.channels(), [{ id: 9, name: 'Sky Sports F1 UK', sport: 'motorsport', country: 'UK' }, { id: 51, name: 'ABC USA', sport: undefined, country: 'USA' }]);
	assert.deepEqual([daddyLive.lists(9), daddyLive.lists(70), daddyLive.lists(77)], [true, true, false]);
	assert.equal(tv.pageText.decodeText('Pok&eacute;mon &amp; Ocean&#8217;s &unknown; &#x1F600;'), 'Pokémon & Ocean’s &unknown; 😀');
	assert.equal(tv.pageText.pageText('<b>A</b> &nbsp;\n<i>B</i>'), 'A B');
	console.log("DaddyLive's schedule: days that run past midnight, shows, and channels of the same name.");
}

/* ------------------------------------------------ Everything together, and what's saved */
{
	clockAt();
	const now = Date.now();
	const starts = (hoursAgo) => new Date(now - hoursAgo * HOUR).toISOString();
	const site = (name, from, games, channels = []) => ({
		name, has: (id) => id >= from && id < from + 100_000, games: async () => games, waiting: () => false, channels: async () => channels,
		lists: (id) => channels.some((c) => c.id === id), link: async () => null, trouble() {}, state: () => ({})
	});
	const nba = { sport: 'basketball', league: 'NBA' };
	const shared = game('Utah Jazz vs New York Knicks', starts(1), { id: 'first', ...nba, channels: [{ id: 1, name: 'Sky Sport 1 NZ' }, { id: 2, name: 'MSG USA' }] });
	const sites = {
		daddyLive: site('DaddyLive', 1, [shared, game('Long over', starts(4), { id: 'over', ...nba }), game('Persib vs Bali', starts(1), { league: 'Indonesia - Super League' })], [{ id: 2, name: 'MSG USA', sport: undefined, country: 'USA' }]),
		cdnLiveTv: site('cdnlivetv', 100_000, []),
		theTvApp: site('TheTVApp', 200_000, [game('New York Knicks vs Utah Jazz', starts(1), { id: 'second', ...nba, channels: [{ id: 200_001, name: 'TheTVApp' }] })]),
		streamFree: site('StreamFree', 300_000, []),
		onDemand: site('OnDemand', 400_000, [], [{ id: 400_001, name: 'NFL Network (OnDemand)', sport: 'football', country: 'USA' }]),
		tdtChannels: site('TDTChannels', 5_000_000, [], [{ id: 5_000_001, name: 'La 1', country: 'Spain' }, { id: 5_000_002, name: 'DW English', country: 'International' }])
	};
	answers = [];
	const { games, db, live, picks } = liveTv({ sites });
	const guide = await games.liveGuide();
	assert.deepEqual(guide.games.map((g) => [g.title, g.also, g.local, g.channels.length]).sort(), [['Persib vs Bali', undefined, false, 1], ['Utah Jazz vs New York Knicks', ['second'], true, 3]], 'joined, and what is over is gone');
	assert.equal(guide.games.find((g) => g.id === 'first').best, 2, 'the American channel plays it in the USA');
	assert.deepEqual(guide.channels.map((c) => [c.name, c.sports]), [['MSG USA', ['basketball']], ['NFL Network (OnDemand)', ['football']], ['La 1', []], ['DW English', []]]);
	assert.equal((await games.liveGame('second')).channels.length, 3, 'found by any site\'s id, with every channel');
	assert.equal(await games.liveGame('nobody'), null);
	for (let i = 0; i < 2; i++) picks.noteChannelPlayed('NBA', 'basketball', { id: 200_001, name: 'TheTVApp' }, true);
	assert.equal((await games.liveGame('first')).best, 200_001, 'what plays well is learned by name for a site whose numbers are one game\'s only');

	db.saveLive('game', 'second', 'x', JSON.stringify({ ...shared, id: 'second' }));
	db.saveLive('game', 'moved', 'x', JSON.stringify({ ...shared, id: 'moved', start: shared.start + 10 * MINUTE, score: { a: '1', b: '0', state: 'in', detail: '' } }));
	db.saveLive('game', 'gone', 'x', JSON.stringify(game('Long gone', starts(20), { id: 'gone', score: { a: '1', b: '0', state: 'in', detail: '' } })));
	const saved = games.savedGames(guide.games);
	assert.deepEqual(saved.map((g) => [g.id, g.also]), [['first', ['second', 'moved']]], 'saved from two sites: there once, and it can be taken off by either');
	assert.deepEqual(db.rows.map((r) => r.key), ['second', 'moved'], 'one long over is let go');
	db.rows.push({ kind: 'recent', key: '2', name: 'MSG USA' }, { kind: 'recent', key: '200077', name: 'Yesterday\'s game' });
	assert.deepEqual(games.recentChannels(), [{ id: 2, name: 'MSG USA' }]);

	const { POST } = loadTs('src/routes/api/live/saved/+server.ts', { '$lib/server/db/queries': db, '$lib/server/liveGames': games });
	const send = (body) => POST({ request: new Request('http://catalog/', { method: 'POST', body: JSON.stringify(body) }) });
	await send({ kind: 'game', id: 'first', saved: false });
	assert.deepEqual(db.rows.filter((r) => r.kind === 'game').map((r) => r.key), ['moved'], 'taken off under the other site\'s id too');
	await send({ kind: 'game', game: saved[0], saved: false });
	assert.equal(db.rows.filter((r) => r.kind === 'game').length, 0);
	await send({ kind: 'game', id: 'second', saved: true });
	assert.equal(db.rows.at(-1).key, 'first');
	await assert.rejects(send({ kind: 'game', id: 'nobody', saved: true }), { status: 404 });
	assert.equal(live.timeGroup(shared), 'On now');
	console.log('The whole guide: joined, picked, and saved games found again under any name.');
}

/* ------------------------------------------------ The playlist the player gets */
{
	clockAt();
	const trusted = [];
	const pieces = [];
	const noted = [];
	const links = [];
	let troubles = 0;
	const site = { name: 'Test', has: (id) => id < 100, link: async (id, fresh) => links.shift() ?? null, trouble: () => troubles++, server: () => 'cast' };
	const { livePlaylist, plutoPlaylist } = loadTs('src/lib/server/livePlaylist.ts', {
		'./liveGames': { liveSiteOf: (id) => (site.has(id) ? site : undefined) },
		'./liveShare': { sharedLivePiece: async (address) => (pieces.push(address), 'x') },
		'./liveTries': { noteLiveTry: (...what) => noted.push(what) },
		'./relayHosts': { trustLiveHost: (url, headers) => trusted.push([url.host, headers]), liveHeadersFor: () => ({}) },
		'./sources/daddylive': { openSealedPlaylist: async (text, key) => { if (key !== 'right') throw new Error('wrong key'); return text.replaceAll('sealed', 'https://open/1.ts'); } },
		'./sources/pluto': { plutoLiveLink: async (_, fresh) => ({ url: `https://pluto/${fresh ? 'new' : 'old'}/master.m3u8`, headers: {} }), plutoHeaders: () => ({}) }
	});
	const link = (url, more = {}) => ({ url, headers: { Referer: 'r' }, until: Date.now() + MINUTE, ...more });
	const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900\n\nhigh/index.m3u8\n';
	const media = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="../key"\n#EXTINF:4,\n1.ts\n#EXTINF:4,\n2.ts\n#EXTINF:4,\n3.ts\n#EXTINF:4,\nhttps://other/4.ts\n';
	const through = (address) => `/api/watch/relay?u=${encodeURIComponent(address)}`;
	answers = [['live/a/master', master], ['live/a/high/index', media], ['live/expired', new Response('', { status: 403 })], ['live/sealed', '#EXTM3U\nsealed\n'], ['pluto/old', () => new Response('', { status: 410 })], ['pluto/new', '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="sound.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\npicture.m3u8']];
	links.push(link('https://live/a/master.m3u8', { pieces: { 'User-Agent': 'only' } }));
	asked = [];
	const [one, two] = await Promise.all([livePlaylist(1), livePlaylist(1)]);
	assert.equal(one, two, 'every screen gets the same one');
	assert.deepEqual([one.status, one.text.split('\n').filter((l) => l && !l.startsWith('#'))], [200, ['https://live/a/high/1.ts', 'https://live/a/high/2.ts', 'https://live/a/high/3.ts', 'https://other/4.ts'].map(through)]);
	assert.ok(one.text.includes(`URI="${through('https://live/a/key')}"`));
	assert.deepEqual(pieces, ['https://live/a/high/2.ts', 'https://live/a/high/3.ts', 'https://other/4.ts'], 'the newest three are fetched ahead');
	assert.ok(trusted.every(([, headers]) => headers['User-Agent'] === 'only'));
	assert.deepEqual([times('master'), times('low'), noted.at(-1)], [1, 0, [1, 'cast', 'played']]);

	links.push(link('https://live/expired.m3u8'), link('https://live/a/high/index.m3u8'));
	assert.equal((await livePlaylist(2)).status, 200, 'a link that ran out is asked for again, once');
	assert.equal(troubles, 1);
	assert.deepEqual([await livePlaylist(3), noted.at(-1)], [{ status: 502, text: "The channel's server didn't answer" }, [3, 'cast', 'no link']]);
	links.push(link('https://live/expired.m3u8'));
	await livePlaylist(4);
	assert.equal(noted.at(-1)[2], 'playlist 403, then no fresh link');
	links.push(link('https://live/a/high/index.m3u8'));
	assert.equal((await livePlaylist(4)).status, 200, 'one that failed is tried again at the next ask');
	links.push(link('https://live/sealed.m3u8', { key: 'right' }), link('https://live/sealed.m3u8', { key: 'wrong' }), link('https://live/sealed.m3u8', { key: 'wrong' }), link('https://live/film.mp4', { direct: true }));
	assert.ok((await livePlaylist(5)).text.includes(through('https://open/1.ts')));
	await livePlaylist(6);
	assert.equal(noted.at(-1)[2], "sealed playlist wouldn't open");
	assert.equal((await livePlaylist(7)).redirect, '/api/live/direct?ch=7');
	assert.equal((await livePlaylist(500)).status, 404);
	const pluto = await plutoPlaylist('abc');
	assert.deepEqual([pluto.status, pluto.text.includes(`URI="${through('https://pluto/new/sound.m3u8')}"`), pluto.text.includes(through('https://pluto/new/picture.m3u8'))], [200, true, true]);
	console.log('The playlist: one answer for every screen, the sharpest picture, a new link when one ran out.');
}
{
	// Soccer replays: the site doesn't say when a match was. ESPN's month does, asked once and only for matches without a day.
	clockAt('2026-12-24T12:00Z');
	const files = liveTv();
	const { findSoccerDays } = loadTs('src/lib/server/soccerDays.ts', {
		'./atMost': loadTs('src/lib/server/atMost.ts'), './sameGame': files.same, './teamArt': files.art
	});
	const match = (date, home, away, short = {}) => ({
		date, competitions: [{ competitors: [home, away].map((name) => ({ team: { displayName: name, shortDisplayName: short[name] ?? name } })) }]
	});
	const replay = (league, title, date = '') => ({ id: title, sport: 'soccer', league, title, date, poster: null, page: '' });
	asked = [];
	answers = [
		['ger.1/scoreboard?dates=202612&', { events: [match('2026-12-13T14:30Z', 'Mainz', 'FC Cologne'), match('2026-12-04T19:30Z', 'Bayern Munich', 'SC Paderborn 07')] }],
		['ger.1/scoreboard?dates=202611&', { events: [match('2026-11-28T14:30Z', 'FC Augsburg', 'Bayern Munich')] }],
		['fra.1/scoreboard?dates=202612&', { events: [match('2026-12-19T20:00Z', 'Stade Rennais', 'AS Monaco', { 'Stade Rennais': 'Rennes', 'AS Monaco': 'Monaco' })] }],
		['scoreboard', { events: [] }]
	];
	const list = [
		replay('Bundesliga', 'Mainz 05 vs 1. FC Köln'), replay('Bundesliga', 'Bayern München vs Paderborn'), replay('Bundesliga', 'Augsburg vs Bayern München'),
		replay('Ligue 1', 'Rennes vs Monaco'), replay('Premier League', 'Arsenal vs Chelsea', '2026-12-01'), replay('Super Cup', 'PSG vs Tottenham')
	];
	await findSoccerDays(list);
	assert.deepEqual(list.map((r) => r.date), ['2026-12-13', '2026-12-04', '2026-11-28', '2026-12-19', '2026-12-01', '']);
	// (Nothing about England, whose match has its day, nor about a cup ESPN has no list for.)
	assert.deepEqual(asked.map((url) => url.match(/soccer\/([^/]+)\/.*dates=(\d+)/).slice(1).join(' ')).sort(), ['fra.1 202612', 'ger.1 202611', 'ger.1 202612']);
	// One it couldn't find isn't asked about again at once; when ESPN doesn't answer, it is.
	const lost = [replay('Bundesliga', 'Hoffenheim vs Union Berlin'), replay('Serie A', 'Milan vs Como')];
	answers.unshift(['ita.1', () => new Response('', { status: 503 })]);
	asked = [];
	await findSoccerDays(lost);
	await findSoccerDays(lost);
	assert.deepEqual([times('dates=202612'), times('ger.1'), times('ita.1')], [2, 2, 8]);
	assert.deepEqual(lost.map((r) => r.date), ['', '']);
	clockAt(null);
	console.log('Soccer replays: the day each match was played, from its league’s month.');
}

/* ------------------------------------------------ Live cards, captions and the team-art poster */
{
	const live = tv.live;
	assert.equal(live.livePosterUrl(null), null);
	assert.equal(live.livePosterUrl({ id: 'g1', sport: 'basketball', poster: 'https://pictures.test/show.jpg' }), 'https://pictures.test/show.jpg', "a show's own poster wins");
	assert.equal(live.livePosterUrl({ id: 'g1', sport: 'basketball', art: { teams: [{ name: 'A', logo: 'a', color: '#111111' }, { name: 'B', logo: 'b', color: '#222222' }] } }),
		'/api/live/poster?game=g1', 'a team game gets its two teams made into a poster');
	assert.equal(live.livePosterUrl({ id: 'g1', sport: 'hockey' }), '/sports/hockey.jpg');
	assert.equal(live.livePosterUrl({ id: 'g1', sport: 'badminton' }), '/sports/other.jpg', "a sport without a photo uses the other sports photo");
	assert.equal(live.livePosterUrl({ id: 'g1', sport: 'basketball', art: { teams: [{ name: 'A', logo: 'a', color: '#111111' }] } }), '/sports/basketball.jpg');

	const offer = { playing: true, download: false, live: true, replay: false, sharedReplay: false, canMake: false };
	assert.equal(live.offersLiveCaptions(offer), true, 'live always offers auto-generated subtitles, even when the channel carries its own, on computer, phone and TV');
	assert.equal(live.offersLiveCaptions({ ...offer, playing: false }), false);
	assert.equal(live.offersLiveCaptions({ ...offer, download: true }), false);
	assert.equal(live.offersLiveCaptions({ ...offer, live: false, replay: true }), true, 'a replay offers it when the full caption job is not offered');
	assert.equal(live.offersLiveCaptions({ ...offer, live: false, replay: true, sharedReplay: true }), false, 'a YouTube copy plays in its own player');
	assert.equal(live.offersLiveCaptions({ ...offer, live: false, replay: true, canMake: true }), false);
	assert.equal(live.offersLiveCaptions({ ...offer, live: false, replay: false }), false);

	let stored = {
		id: 'game-art-1', sport: 'basketball', league: 'NBA', title: 'Boston Celtics vs Los Angeles Lakers', start: Date.now() - HOUR,
		channels: [], art: { teams: [
			{ name: 'Boston Celtics', logo: 'https://logos.test/celtics.svg', color: '#007a33' },
			{ name: 'Los Angeles Lakers', logo: 'https://logos.test/lakers.svg', color: '#552583' }
		] }
	};
	const poster = loadTs('src/routes/api/live/poster/+server.ts', {
		'$lib/live': live,
		'$lib/server/db/queries': { liveContinueGame: (id) => (id === stored.id ? stored : null) }
	});
	answers = [
		['logos.test/celtics.svg', () => new Response('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>', { headers: { 'content-type': 'image/svg+xml' } })],
		['logos.test/lakers.svg', () => new Response('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>', { headers: { 'content-type': 'image/svg+xml' } })]
	];
	asked = [];
	const made = await poster.GET({ url: new URL('http://catalog.test/api/live/poster?game=game-art-1') });
	const svg = await made.text();
	assert.equal(made.status, 200);
	assert.match(made.headers.get('content-type'), /^image\/svg\+xml/);
	assert.match(made.headers.get('cache-control'), /private/);
	assert.match(svg, /#007a33/);
	assert.match(svg, /#552583/);
	assert.match(svg, /Boston Celtics/);
	assert.match(svg, /Los Angeles Lakers/);
	assert.match(svg, /data:image\/svg\+xml;base64,/);
	assert.ok(asked.includes('https://logos.test/celtics.svg') && asked.includes('https://logos.test/lakers.svg'), 'team logos are fetched once and embedded in the SVG');

	// A title with markup is escaped, and a game with no team art still gets its sport colour and initials.
	stored = { id: 'game-art-2', sport: 'hockey', league: 'NHL', title: 'Rangers <script> & "Friends"', start: Date.now() - HOUR, channels: [] };
	const plain = await poster.GET({ url: new URL('http://catalog.test/api/live/poster?game=game-art-2') });
	const plainSvg = await plain.text();
	assert.equal(plain.status, 200);
	assert.ok(!plainSvg.includes('<script>'), 'the game title is escaped');
	assert.match(plainSvg, /Rangers &lt;script&gt; &amp; &quot;Friends&quot;/);
	assert.match(plainSvg, /#0f6475/, "no team colour: the sport's colour");
	assert.equal((await poster.GET({ url: new URL('http://catalog.test/api/live/poster?game=missing') })).status, 404);

	// A finished game's card: its matching replay is found only while it can still play; no match gives the ended state.
	const gameReplayMatch = loadTs('src/lib/server/gameReplayMatch.ts', { './sameGame': tv.same });
	const feed = (from, id, date, title, more = {}) => ({ from, id, sport: 'basketball', kind: 'NBA', title, line: '', date, poster: null, channel: 'NBA', ...more });
	const lakersGame = { id: 'g-lakers', title: 'Boston Celtics vs Los Angeles Lakers', sport: 'basketball', league: 'NBA', start: Date.parse('2026-12-29T20:00:00Z') };
	assert.deepEqual(gameReplayMatch.rankGameReplays(lakersGame, [
		feed('channel', 'wrong-day', '2026-12-20', 'Boston Celtics vs Los Angeles Lakers | FULL GAME'),
		feed('channel', 'other-teams', '2026-12-29', 'Boston Celtics vs Miami Heat | FULL GAME'),
		feed('channel', 'other-sport', '2026-12-29', 'Boston Celtics vs Los Angeles Lakers | FULL GAME', { sport: 'soccer' }),
		feed('channel', 'highlights', '2026-12-29', 'Boston Celtics vs Los Angeles Lakers | HIGHLIGHTS'),
		feed('channel', 'full-next-day', '2026-12-30', 'Los Angeles Lakers vs Boston Celtics | FULL GAME'),
		feed('recent', 'recent-game', '2026-12-29', 'Celtics vs Lakers')
	]).map((one) => one.id), ['recent-game', 'full-next-day', 'highlights'], 'same teams and sport in the right days; the full game before highlights');

	let lookup = 'found';
	const kept = {
		'g-finished': { ...lakersGame, id: 'g-finished', start: Date.now() - 6 * HOUR, channels: [] },
		'g-live': { ...lakersGame, id: 'g-live', start: Date.now() - HOUR, channels: [] }
	};
	const serverLoad = loadTs('src/routes/watch/+page.server.ts', {
		'$lib/live': live,
		'$lib/server/db/queries': { liveContinueGame: (id) => kept[id] ?? null },
		'$lib/server/replaysFeed': { findGameReplay: async () => (lookup === 'found' ? { id: 'channel:abc123', title: 'Celtics vs Lakers | FULL GAME' } : null) }
	});
	const event = (query) => ({ url: new URL('http://catalog.test/watch?' + query) });
	const redirectOf = async (query) => {
		try { return await serverLoad.load(event(query)); }
		catch (error) { return { status: error.status, location: error.location }; }
	};
	assert.deepEqual(await redirectOf('live=44&name=ESPN&game=g-finished'), { status: 302, location: '/watch?replay=channel%3Aabc123&name=Celtics+vs+Lakers+%7C+FULL+GAME' }, 'a finished game opens its replay');
	assert.deepEqual(await redirectOf('live=44&name=ESPN&game=g-finished&at=123'), { status: 302, location: '/watch?replay=channel%3Aabc123&name=Celtics+vs+Lakers+%7C+FULL+GAME' });
	lookup = 'none';
	assert.deepEqual(await redirectOf('live=44&name=ESPN&game=g-finished'), { status: 302, location: '/watch?live=44&name=ESPN&game=g-finished&ended=1' }, 'no replay: the ended state, never whatever is on the channel now');
	assert.deepEqual(await redirectOf('live=44&name=ESPN&game=g-finished&ended=1'), {}, 'ended state already marked: no loop');
	assert.deepEqual(await redirectOf('live=44&name=ESPN&game=g-finished&replay=channel%3Aabc123'), {}, 'the replay page itself is left alone');
	assert.deepEqual(await serverLoad.load(event('live=44&name=ESPN&game=g-live')), {}, 'a game still on is left alone');
	assert.deepEqual(await serverLoad.load(event('live=44&name=ESPN')), {}, 'a plain channel card is left alone');
	assert.match(readFileSync('src/lib/server/db/queries.ts', 'utf8'), /const posterUrl = livePosterUrl\(one\.game\)/, 'live Continue cards use the team-art poster');
	assert.match(readFileSync('src/lib/WatchPlayer.svelte', 'utf8'), /if \(liveEnded\)\s*\{[\s\S]{0,220}This game has ended and no replay was found yet\./, 'the player shows the ended state and does not start the channel');
	assert.match(readFileSync('src/lib/WatchPlayer.svelte', 'utf8'), /canLiveCaptions[\s\S]{0,300}offersLiveCaptions\(/, 'the player offers live captions from the sound on live TV');
	console.log('Live cards: team-art posters, generated live captions on live TV, and finished games opening their replay (or the ended state).');
}

/* ------------------------------------------------ Auto-generated subtitles for phone and TV */
{
	const profile = loadTs('src/lib/server/profile.ts', {
		'node:async_hooks': { AsyncLocalStorage: class { run(_store, fn) { return fn(); } getStore() { return undefined; } } }
	});
	const captionUrls = loadTs('src/lib/server/captionUrls.ts');
	assert.equal(captionUrls.allowedCaptionUrl('https://cdn.example/live.m3u8'), 'https://cdn.example/live.m3u8');
	assert.equal(captionUrls.allowedCaptionUrl('/api/watch/relay?u=x'), '/api/watch/relay?u=x');
	for (const bad of ['http://127.0.0.1:4173/api/diagnostics', 'http://localhost/x.m3u8', 'http://192.168.1.9/x.m3u8', 'http://10.0.0.2/x.m3u8', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/x', 'http://[fd00::1]/x', 'ftp://cdn.example/x', '//evil.test/x']) {
		assert.equal(captionUrls.allowedCaptionUrl(bad), undefined, `phone/TV stream address refused: ${bad}`);
	}
	assert.equal(captionUrls.allowedCaptionUrl('http://127.0.0.1:8080/test.m3u8', true), 'http://127.0.0.1:8080/test.m3u8', 'the computer\'s own player may use its local test stream');
	assert.equal(captionUrls.allowedCaptionUrl('http://192.168.1.20:4173/api/watch/relay?u=x', false, '192.168.1.20:4173'), '/api/watch/relay?u=x', 'a phone\'s address back to this Catalog becomes app-relative');

	let asked = null;
	let prepared = 0;
	let transcribed = 0;
	const auto = {
		askAutoCaptions: (input) => { asked = input; return { state: 'asked', progress: 0 }; },
		autoCaptionState: () => ({ state: 'idle' }),
		currentAutoCaptionJob: () => false,
		finishAutoCaption: () => true,
		nextAutoCaptionJob: () => null,
		noteAutoCaptionProgress: () => {}
	};
	const asr = {
		asrState: () => ({ model: 'ready', worker: 'ready' }),
		prepareAsr: () => { prepared++; },
		transcribeAsr: async () => { transcribed++; return { tokens: ['Hi'], timestamps: [0], durations: [0.4] }; }
	};
	const api = loadTs('src/routes/api/watch/auto-captions/+server.ts', {
		'$lib/server/autoCaptions': auto, '$lib/server/asr': asr, '$lib/server/captionUrls': captionUrls, '$lib/server/profile': profile
	});
	const liveApi = loadTs('src/routes/api/watch/auto-captions/live/+server.ts', { '$lib/server/asr': asr });
	const chunkApi = loadTs('src/routes/api/watch/auto-captions/chunk/+server.ts', {
		'$lib/server/asr': asr, '$lib/server/autoCaptions': auto, '$lib/server/profile': profile
	});
	const event = (path, init = {}, remote = true) => {
		const url = new URL('http://catalog.test' + path);
		const headers = new Headers(init.headers || {});
		headers.set('host', url.host);
		if (remote) headers.set('x-forwarded-for', '192.168.1.50');
		return { url, request: new Request(url, { ...init, headers }), getClientAddress: () => (remote ? '192.168.1.50' : '127.0.0.1') };
	};
	let res = await api.GET(event('/api/watch/auto-captions?model=1'));
	assert.equal(res.status, 200, 'a phone or TV can ready the speech model');
	assert.equal(prepared, 1);
	assert.equal((await res.json()).model, 'ready');
	res = await api.GET(event('/api/watch/auto-captions?copy=fid:1&language=en&audio=en'));
	assert.equal(res.status, 200);
	assert.equal((await res.json()).state, 'idle');
	// The hidden /caption-maker page's own routes stay on the computer.
	assert.equal((await api.GET(event('/api/watch/auto-captions?work=1'))).status, 403);
	assert.equal((await api.GET(event('/api/watch/auto-captions?key=a&generation=b'))).status, 403);
	assert.equal((await api.PUT(event('/api/watch/auto-captions', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'a' }) }))).status, 403);
	assert.equal((await chunkApi.POST(event('/api/watch/auto-captions/chunk?key=a&generation=b', { method: 'POST', body: new Uint8Array(640) }))).status, 403);

	res = await api.POST(event('/api/watch/auto-captions', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ copy: 'fid:9001', master: 'https://cdn.example/dual.m3u8', rendition: '/api/watch/relay?u=en.m3u8', language: 'en', audio: 'en', show: 'Phone Show', title: 'Phone Show', duration: 1800 })
	}));
	assert.equal(res.status, 200, 'a phone or TV can ask the computer to generate English subtitles');
	assert.equal((await res.json()).state, 'asked');
	assert.equal(asked?.master, 'https://cdn.example/dual.m3u8');
	assert.equal(asked?.rendition, '/api/watch/relay?u=en.m3u8');
	// A phone's own HLS rendition address (absolute on the address it reached Catalog by) is kept too.
	res = await api.POST(event('/api/watch/auto-captions', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ copy: 'fid:9002', master: 'https://cdn.example/dual.m3u8', rendition: 'http://catalog.test/api/watch/relay?u=en.m3u8', language: 'en', audio: 'en' })
	}));
	assert.equal(res.status, 200);
	assert.equal(asked?.rendition, '/api/watch/relay?u=en.m3u8');
	res = await api.POST(event('/api/watch/auto-captions', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ copy: 'fid:9002', master: 'https://cdn.example/manifest.mpd', rendition: 'dash:2', language: 'en', audio: 'en' })
	}));
	assert.equal(res.status, 200);
	assert.equal(asked?.rendition, 'dash:2', 'the selected DASH audio track stays');
	const previous = asked;
	res = await api.POST(event('/api/watch/auto-captions', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ copy: 'fid:1', master: 'http://192.168.1.1/admin.m3u8' })
	}));
	assert.equal(res.status, 400, 'a remote screen cannot make the computer caption a private-network stream');
	assert.equal(asked, previous);
	res = await api.POST(event('/api/watch/auto-captions', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ copy: 'fid:1', master: 'http://127.0.0.1:9999/test.m3u8', language: 'en', audio: 'en' })
	}, false));
	assert.equal(res.status, 200, 'the computer\'s own player may still caption its local test stream');
	assert.equal(asked?.master, 'http://127.0.0.1:9999/test.m3u8');

	res = await liveApi.GET(event('/api/watch/auto-captions/live'));
	assert.equal(res.status, 200, 'a phone or TV can read the model state for live subtitles');
	res = await liveApi.POST(event('/api/watch/auto-captions/live', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Float32Array(160).buffer }));
	assert.equal(res.status, 200, 'a phone or TV can send live audio stretches to the computer');
	assert.equal(transcribed, 1);
	assert.equal((await res.json()).tokens?.[0], 'Hi');
	console.log('Auto-generated subtitles: phone/TV route access, URL safety and local-only hidden routes passed.');
}

clearInterval(awake);
console.log('Live TV passed.');
