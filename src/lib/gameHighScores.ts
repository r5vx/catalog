import type { NameStyle } from './nameStyle';
import { ANIME_GAME_NAME } from './gameNames.ts';

type Mode = 'choice' | 'typed';
type Board =
	| { game: 'anisong'; daily: boolean; level: string; mode: Mode }
	| { game: 'catasong'; daily: boolean; genre: string; mode: Mode }
	| { game: 'freeze'; daily: true }
	| { game: 'freeze'; daily: false; level: string };

export type Player = {
	id: string;
	name: string;
	avatar: number;
	nameStyle?: NameStyle | null;
	bests: Record<string, number>;
	bestAt?: Record<string, number>;
	me?: boolean;
	/** The meeting point already masked the name if it needed it (profanity.ts shownName). */
	nameChecked?: boolean;
};

/** Only players confirmed by the accepted-friends list; fail closed on a missing/old list. */
export function friendsOnLeaderboard<T extends { id: string }>(players: T[], friends: { id: string }[] | null | undefined): T[] {
	const accepted = new Set((friends ?? []).map((friend) => friend.id).filter(Boolean));
	return players.filter((player) => accepted.has(player.id));
}

/**
 * Boards sent to the meeting point. "My movies" and typed-in Catasong genres ("q:…") stay on this
 * computer: nobody else has the same one.
 */
export const isShared = (board: string) => board !== 'freeze|mine' && !board.includes('|q:') && board.length <= 60;

export function streakUnit(daily: boolean): string {
	return daily ? 'day streak' : 'in a row';
}

type Level = { value: string; label: string };

function describeBoard(key: string, anisong: Level[], freeze: Level[], genres: { key: string; label: string }[]) {
	const [game, setting, mode, ...extra] = key.split('|');
	const answer = mode === 'choice' ? 'Multiple choice' : 'Type it';
	if (key === 'freeze-day') return { board: { game: 'freeze', daily: true } as const, game: 'Freeze Frame', settings: 'Daily' };
	if (game === 'freeze' && setting !== 'mine' && mode === undefined) {
		const level = freeze.find((option) => option.value === setting);
		if (level) return { board: { game, daily: false, level: setting } as const, game: 'Freeze Frame', settings: `Endless · ${level.label}` };
	}
	if (extra.length || (mode !== 'choice' && mode !== 'typed')) return null;
	if (game === 'anisong' || (game === 'anisong-day' && setting === 'easy')) {
		const level = anisong.find((option) => option.value === setting);
		const daily = game === 'anisong-day';
		if (level) return { board: { game: 'anisong', daily, level: setting, mode } as const, game: ANIME_GAME_NAME, settings: `${daily ? 'Daily' : level.label} · ${answer}` };
	}
	if (game === 'catasong' || game === 'catasong-day') {
		const genre = genres.find((option) => option.key === setting);
		if (genre) {
			const daily = game === 'catasong-day';
			return { board: { game: 'catasong', daily, genre: setting, mode } as const, game: 'Catasong', settings: `${daily ? 'Daily' : 'Endless'} · ${genre.label} · ${answer}` };
		}
	}
	return null;
}

export function recentHighScores(friends: Player[], anisong: Level[], freeze: Level[], genres: { key: string; label: string }[]) {
	const records = friends.flatMap((friend) => Object.entries(friend.bestAt ?? {}).flatMap(([key, at]) => {
		const score = friend.bests[key];
		if (!Number.isFinite(score) || score <= 0 || !Number.isFinite(at) || at <= 0 || at > 8.64e15) return [];
		const description = describeBoard(key, anisong, freeze, genres);
		if (!description) return [];
		const board: Board = description.board;
		return [{ friend, key, score, at, ...description, board }];
	})).sort((a, b) => b.at - a.at || a.friend.name.localeCompare(b.friend.name) || a.key.localeCompare(b.key));
	const seen = new Map<string, number>();
	return records.map((record) => {
		const turn = seen.get(record.friend.id) ?? 0;
		seen.set(record.friend.id, turn + 1);
		return { turn, record };
	}).sort((a, b) => a.turn - b.turn).map(({ record }) => record);
}
