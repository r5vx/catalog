/**
 * Pair a live game that has finished with a replay of the same game in Replays: same sport and
 * teams (via sameGame.ts), on the day it was played or the next couple of days (a channel's full
 * game upload often comes the next day). The caller checks the chosen replay plays.
 */
import type { LiveGame } from '$lib/live';
import type { FeedItem } from './sources/replayFeed';
import { compared, sameGame } from './sameGame';

type MatchableGame = Pick<LiveGame, 'id' | 'title' | 'sport' | 'league' | 'start'>;
const DAY = 86_400_000;

function dayOfDate(value: string): number | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
	if (!match) return null;
	return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY;
}

const HIGHLIGHTS = /\b(?:highlights?|recap|condensed|top plays|best plays|all goals|goals?|analysis|preview|press conference|interview|reaction)\b/i;
const FULL = /\b(?:full (?:game|match|event|show|replay)|full-game|replay)\b/i;

/** Candidate replays, best first: same teams/sport, near the game's date, full games before highlights. */
export function rankGameReplays(game: MatchableGame, items: FeedItem[]): FeedItem[] {
	const start = Number(game.start);
	if (!Number.isFinite(start) || start <= 0) return [];
	const gameDay = Math.floor(start / DAY);
	const home = compared({ id: game.id, sport: game.sport, league: game.league, title: game.title, start, channels: [] } as LiveGame);
	const ranked: { item: FeedItem; score: number }[] = [];
	const seen = new Set<string>();
	for (const item of items) {
		if (!item || !item.id || !item.title) continue;
		if (game.sport !== 'other' && item.sport !== game.sport) continue;
		const day = dayOfDate(item.date);
		if (day === null) continue;
		const apart = Math.abs(day - gameDay);
		if (apart > 3) continue;
		const key = `${item.from}|${item.id}`;
		if (seen.has(key)) continue;
		const away = compared({ id: item.id, sport: item.sport, league: item.kind, title: item.title, start, channels: [] } as LiveGame);
		if (sameGame(home, away, start) === null) continue;
		seen.add(key);
		const text = `${item.title} ${item.line} ${item.kind}`;
		let score = apart * 8;
		if (HIGHLIGHTS.test(text)) score += 25;
		if (FULL.test(text)) score -= 2;
		if (item.from === 'recent') score -= 1;
		ranked.push({ item, score });
	}
	return ranked.sort((a, b) => a.score - b.score || b.item.date.localeCompare(a.item.date) || a.item.id.localeCompare(b.item.id)).map((one) => one.item);
}
