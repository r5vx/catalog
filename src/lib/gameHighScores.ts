type Mode = 'choice' | 'typed';
type Board =
	| { game: 'anisong'; level: string; mode: Mode }
	| { game: 'catasong'; daily: boolean; genre: string; mode: Mode }
	| { game: 'freeze'; daily: true }
	| { game: 'freeze'; daily: false; level: string };

export type Player = {
	id: string;
	name: string;
	avatar: number;
	bests: Record<string, number>;
	bestAt?: Record<string, number>;
	me?: boolean;
};

type Level = { value: string; label: string };

function describeBoard(key: string, anisong: Level[], freeze: Level[], genres: { key: string; label: string }[]) {
	const [game, setting, mode, ...extra] = key.split('|');
	const answer = mode === 'choice' ? 'Multiple choice' : 'Type it';
	if (key === 'freeze-day') return { board: { game: 'freeze', daily: true } as const, game: 'Freeze Frame', settings: 'Daily' };
	if (game === 'freeze' && mode === undefined) {
		const level = freeze.find((option) => option.value === setting);
		if (level) return { board: { game, daily: false, level: setting } as const, game: 'Freeze Frame', settings: `Endless · ${level.label}` };
	}
	if (extra.length || (mode !== 'choice' && mode !== 'typed')) return null;
	if (game === 'anisong') {
		const level = anisong.find((option) => option.value === setting);
		if (level) return { board: { game, level: setting, mode } as const, game: 'Anisong', settings: `${level.label} · ${answer}` };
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
	return friends.flatMap((friend) => Object.entries(friend.bestAt ?? {}).flatMap(([key, at]) => {
		const score = friend.bests[key];
		if (!Number.isFinite(score) || score <= 0 || !Number.isFinite(at) || at <= 0 || at > 8.64e15) return [];
		const description = describeBoard(key, anisong, freeze, genres);
		if (!description) return [];
		const board: Board = description.board;
		return [{ friend, key, score, at, ...description, board }];
	})).sort((a, b) => b.at - a.at || a.friend.name.localeCompare(b.friend.name) || a.key.localeCompare(b.key)).slice(0, 5);
}
