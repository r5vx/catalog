/** Seen IDs belong to the current pass through a pool. Keep the last pick across the boundary. */
export type Cycle = { seen: number[]; last?: number };

export function cycleChoices<T>(pool: T[], id: (item: T) => number, cycle: Cycle, complete = true) {
	const seen = new Set(cycle.seen);
	const fresh = pool.filter((item) => !seen.has(id(item)));
	if (fresh.length || !complete || !pool.length) return { choices: fresh, reset: false };
	const others = pool.filter((item) => id(item) !== cycle.last);
	return { choices: others.length ? others : pool, reset: true };
}

export function recordPick(cycle: Cycle, id: number, reset: boolean): Cycle {
	return { seen: [...(reset ? [] : cycle.seen), id], last: id };
}
