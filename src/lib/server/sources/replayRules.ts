import type { Sport } from '../../live';
import type { OfficialWork } from './official';

/**
 * Which official channel uploads are whole games, shared by the replay list (publisherReplays.ts)
 * and the check for new uploads (newReplays.ts), which mustn't load the 124,000-row list.
 */
export type SportsReplay = { videoId: string; channel: string; uploadTitle: string; date: string; sport: Sport; game?: string; seconds?: number; dateApprox?: boolean };

export const CHANNEL_GROUPS: Partial<Record<Sport, string[]>> = {
	other: ['Action Streaming Live', 'beIN SPORTS Asia', 'Bleacher Report', 'CBS Sports', 'DAZN Canada', 'ESPN', 'FOX Sports', 'House of Highlights', 'NBC Sports', 'Netflix Sports', 'Sky Sports', 'TNT Sports Brasil'],
	soccer: [
		'AFC Clubs', 'AFC National Teams', 'Bundesliga', 'CON.C.A.C.A.F.', 'CONMEBOL', 'FIFA', 'Indian Super League',
		'Japanese High School Football', 'LaLiga', 'Ligue 1', 'Major League Soccer', 'Premier League',
		'Sky Sports Premiere League', 'Serie A',
		'The Emirates FA Cup', 'UEFA'
	],
	football: ['NFL'],
	basketball: ['NBA'],
	baseball: [
		'CPBL', 'Japanese Industrial League', 'KBO League', 'MLB', 'MLB Vault', 'Nippon Professional Baseball',
		'Virtual Kokou Yakyu', 'World Baseball Classic', 'Pacific League English', 'HOY'
	],
	hockey: ['NHL', 'On Ice Perspectives'],
	tennis: ['Australian Open', 'US Open Tennis Championships', 'Wimbledon'],
	fighting: ['All Elite Wrestling', 'UFC - Ultimate Fighting Championship', 'WWE', 'WWE on Netflix', 'WWE Vault'],
	motorsport: [
		'24 Heures du Mans', 'ADAC RAVENOL 24h Nürburgring', 'FIA – Fédération Internationale de l\'Automobile',
		'FIA World Endurance Championship', 'FIA World Rally Championship', 'fim-moto', 'Formula 1', 'Formula E',
		'GTWorld', 'IMSA', 'INDYCAR on FOX', 'MotoGP', 'NASCAR', 'NASCAR Classics', 'NTT INDYCAR SERIES', 'Nürburgring'
	],
	cricket: ['Big Bash League'],
	golf: ['PGA TOUR', 'TGL', 'The Masters'],
	rugby: ['World Rugby'],
	esports: [
		'BLAST Premier', 'BLAST Premier CS2 Highlights', 'BLAST Premier VOD Archive', 'BLAST SLAM Dota 2',
		'Classic Tetris', 'ESL Archives', 'ESL Counter-Strike', 'ESL Counter-Strike Highlights', 'ESL Dota 2',
		'Excel Esports', 'iRacing', 'LCK', 'LCK Global', 'LEC', 'Rainbow Six Esports',
		'Rainbow Six Esports Match Vods', 'Rocket League Esports', 'StarLadder CS2',
		'StarLadder CS2 Highlights', 'StarLadder CS2 LIVE', 'VGBootCamp', 'VGBootcamp'
	],
	olympics: [
		'International Judo Federation', 'ISSF - International Shooting Sport Federation',
		'Olympics', 'Paralympics', 'Skating ISU', 'World Archery', 'World Athletics'
	],
	darts: ['Professional Darts Corporation'],
	pool: ['Matchroom Pool USA', 'Ultimate Pool UK', 'Ultimate Pool USA', 'World Heyball Tour'],
	chess: ['FIDE Chess'],
	poker: ['World Poker Tour'],
	sailing: ['America\'s Cup', 'SailGP'],
	action: ['Arcteryx', 'Drone Racing League', 'Overtime', 'Red Bull', 'World Airsoft Games', 'World Surf League'],
	shooting: [
		'F-Class Points Series', 'National Rifle League Hunter', 'Practical Competition Shooting League/ PCSL',
		'Precision Rifle Series PRS', 'Shooting USA', 'UAE SWAT Challenge'
	],
	robots: ['Battlebots', 'National Havoc Robot League/NHRL'],
	pickleball: ['PPA Asia Tour'],
	badminton: ['Badminton World Federation/BWF TV']
};
export const sports = Object.fromEntries(
	Object.entries(CHANNEL_GROUPS).flatMap(([sport, channels]) => (channels ?? []).map((channel) => [channel, sport]))
) as Record<string, Sport>;

export function isPublisherReplay(w: OfficialWork) {
	if (w.type !== 'replay' || w.collectionOnly || !sports[w.channel] || !w.year || !/^\d{4}-\d{2}-\d{2}/.test(w.title)) return false;
	const t = w.uploadTitle.replace(/\s+/g, ' ');
	if (/\b(highlights?|condensed|clips?|teasers?|preview|trailer|recap|rehearsal|upcoming|livestream|part [1-9]|ceremony|press conference)\b/i.test(t)) return false;
	// (Korean channels: "매치 하이라이트" is match highlights.)
	if (/하이라이트/.test(t)) return false;
	// These official archives label whole broadcasts by series or session instead of “full game”.
	if (w.channel === 'NBA' && /#NBATogetherLive/i.test(t)) return true;
	if (w.channel === 'NHL' && /^NHL Classic Games:/i.test(t)) return true;
	if (w.channel === 'World Athletics' && /Day \d+ (Morning|Afternoon|Evening) Session/i.test(t)) return true;
	if (w.channel === 'Rocket League Esports' && /\bDay \d+\b/i.test(t) && /\b(?:RLCS|Rocket League World Championship)\b/i.test(t)) return true;
	if (w.channel === 'BLAST Premier VOD Archive' && /\bFull Counter-Strike Match VOD\b/i.test(t)) return true;
	if (w.channel === 'LaLiga' && /\bpartido completo\b/i.test(t)) return true;
	if (w.channel === 'MLB Vault' && /\bClassic Games$|\bWorld Series Game \d+ in FULL\b/i.test(t)) return true;
	if (w.channel === 'MLB' && /#MLBAtHome\b/i.test(t)) return true;
	if (w.channel === 'NFL' && /\bFULL (?:NFC Wild Card|ELECTRIC) GAME\b/i.test(t)) return true;
	if (w.channel === 'The Masters' && /^Watch the Final Round of the \d{4} Masters Tournament$/i.test(t)) return true;
	if (w.channel === 'Excel Esports' && /^FMWC Battle of 16 - .+ Session\b/i.test(t)) return true;
	return /\b(?:full(?:[- ]length| archived?| race| cs2| match)? (?:games?|matches|match|races?|replays?|event|vod)|final round broadcast|replay course)\b/i.test(t) ||
		(/^(MLB|World Baseball Classic|ESL Archives|LEC|LCK Global|LCK|StarLadder CS2|Rainbow Six Esports Match Vods|CON\.C\.A\.C\.A\.F\.)$/.test(w.channel) && /\s(?:v\.?|vs\.?|@)\s/i.test(t));
}
/*
 * Uploads in the channel audit that aren't games (owner, 2026-11-29: "only keep the full games"):
 * previews and pre/post-game shows, recaps, talk shows, award shows, practice streams, short
 * highlight cuts and phone-shaped (vertical) copies, about 470 of 124,149. Whole event broadcasts
 * stay: esports, action sports and robot fights' "FULL SHOW" days, qualifying, Olympic ceremonies.
 */
const EVENT_SHOWS = new Set<Sport>(['esports', 'action', 'robots', 'olympics']);
const FULL_GAME = /\bfull (?:game|match|race)\b/i;
export function notAGame(row: Pick<SportsReplay, 'uploadTitle' | 'sport' | 'seconds'>): boolean {
	const t = row.uploadTitle;
	if (/\bvertical\b/i.test(t)) return true;
	if (/\bgame previews?\b|\bpreviews?\b|\bpredictions?\b|\bpre-?(?:game|match|race|show)\b|\bpost-?(?:game|match|race|show)\b|\bwhat to watch\b/i.test(t) && !FULL_GAME.test(t)) return true;
	if (/\bmini-?movie\b|\b(?:series|day) highlights\b/i.test(t)) return true;
	if (/\beverything (?:that )?happened\b|\bin review\b|\bwrap-?up\b/i.test(t) || (/\brecap\b/i.test(t) && !FULL_GAME.test(t))) return true;
	if (/\bpodcast\b|\bpress conference\b|\bmedia (?:briefing|day)\b|\binterview\b|\bdebate\b|\breaction\b|\bwatch ?(?:along|party)\b|\bdraft\b|\bdocumentary\b|\bvlog\b|\bpod\b/i.test(t)) return true;
	if (/\bfull show\b/i.test(t) && !EVENT_SHOWS.has(row.sport)) return true;
	if (/\bawards?\b|\bgala\b|\b(?:group|playoff|tournament) draw\b|\bfan ?fest\b/i.test(t) && !FULL_GAME.test(t)) return true;
	if (/\b(?:batting|live|open|team) practice\b|\bpractice stream\b|\bwarm-?ups?\b/i.test(t) && !/\bfree practice\b/i.test(t)) return true;
	if (/\bhighlights\b/i.test(t) && !FULL_GAME.test(t) && (row.seconds ?? 0) < 1800) return true;
	return false;
}

