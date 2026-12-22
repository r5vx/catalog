import type { Player } from './gameHighScores';

export type LeaderboardAnswer = { online: boolean; me: Player | null; friends: Player[]; mine: Record<string, number>; error: string };

export function gamesCache<T>(name: string, valid: (value: T) => boolean) {
	const memory = new Map<string, T>();
	const key = (scope: string) => `catalog-games-${name}-v1:${scope}`;
	return {
		read(scope: string): T | null {
			if (memory.has(scope)) return memory.get(scope)!;
			try {
				const saved = JSON.parse(localStorage.getItem(key(scope)) ?? 'null') as T | null;
				if (saved !== null && valid(saved)) {
					memory.set(scope, saved);
					return saved;
				}
			} catch {}
			return null;
		},
		write(scope: string, value: T) {
			if (!valid(value)) return;
			memory.set(scope, value);
			try { localStorage.setItem(key(scope), JSON.stringify(value)); } catch {}
		}
	};
}

// New storage key: older builds cached everyone's global board under the previous name.
export const scoresCache = gamesCache<LeaderboardAnswer>('friends-scores-v2', (value) =>
	typeof value.online === 'boolean' && Array.isArray(value.friends) && !value.error
);

export const artCache = gamesCache<string[]>('art', (value) =>
	Array.isArray(value) && value.length > 0 && value.every((src) => typeof src === 'string')
);
