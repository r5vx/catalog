/** The keys are rewatch numbers, starting at 1. Gaps are watches with no recorded date. */
export function rewatchDays(raw: unknown, count: number): Record<number, string> {
	if (typeof raw === 'string') {
		try {
			raw = JSON.parse(raw);
		} catch {
			return {};
		}
	}
	const days: Record<number, string> = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return days;
	for (const [key, day] of Object.entries(raw)) {
		if (!/^[1-9]\d*$/.test(key) || Number(key) > count) continue;
		if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
		const date = new Date(day);
		if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(day)) days[Number(key)] = day;
	}
	return days;
}
