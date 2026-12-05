import { getOrderCache, saveOrderCache } from '../db/queries';
import { recordPick, type Cycle } from './cycle';

export const cycleKey = (profile: number, game: string, pool: string) => `game-cycle1|${profile}|${game}|${pool}`;

export function readCycle(key: string): Cycle {
	return (getOrderCache(key)?.value as Cycle | undefined) ?? { seen: [] };
}

export function savePick(key: string, cycle: Cycle, id: number, reset: boolean) {
	saveOrderCache(key, recordPick(cycle, id, reset), Date.now());
}
