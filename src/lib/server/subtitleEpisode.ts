type Slot = { season: number; episode: number };
type Arc = { season: number; name: string };

const normalize = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const arcAliases: Record<number, Arc[]> = {
	85937: [
		{ season: 2, name: 'mugen train' },
		{ season: 2, name: 'mugen ressha hen' },
		{ season: 3, name: 'yuukaku hen' },
		{ season: 3, name: 'yukaku hen' },
		{ season: 4, name: 'katanakaji no sato' },
		{ season: 5, name: 'hashira geiko hen' }
	]
};

export function subtitleEpisodeMatches(
	name: string,
	slots: Slot[],
	absolute: number[],
	metadata?: { id: number; season: number; arcs: { number: number; name: string }[] }
): boolean {
	const label = name.split(/[\\/]/).pop() ?? name;
	const normalized = ` ${normalize(label)} `;
	const arcs = [
		...(metadata?.arcs ?? []).flatMap(({ number, name }) =>
			/\barc$/i.test(name) ? [{ season: number, name: name.replace(/\s+arc$/i, '') }] : []),
		...(metadata ? arcAliases[metadata.id] ?? [] : [])
	].filter(({ name }) => normalize(name).length > 0 && normalized.includes(` ${normalize(name)} `));
	if (metadata && arcs.length && !arcs.some(({ season }) => season === metadata.season)) return false;

	const numbered = [...label.matchAll(/(?:^|[^a-z0-9])(?:s(?:eason)?[ ._-]*(\d{1,2})(?:[ ._-]*e(?:p(?:isode)?)?[ ._-]*|\s+-\s+)|(\d{1,2})x)(\d{1,4})(?!\d)(?:[ ._-]*e(\d{1,4})|\s*[-~]\s*e?(\d{1,4})(?!\d|p))?/gi)];
	const includes = (value: number, first: string, last?: string) => value >= Number(first) && value <= Number(last ?? first);
	if (numbered.length) return numbered.some((m) => slots.some((s) =>
		s.season === Number(m[1] ?? m[2]) && includes(s.episode, m[3], m[4] ?? m[5])));

	const absoluteNumber = normalized.match(/\babsolute(?: episode)? (\d{1,4})\b/);
	if (absoluteNumber && absolute.length) return absolute.includes(Number(absoluteNumber[1]));

	const standalone = label.match(/(?:^|[^a-z0-9])e(?:p(?:isode)?)?[ ._-]*(\d{1,4})(?!\d|[a-z])/i);
	const arcNumber = arcs.length ? label.match(/\s-\s(\d{1,4})(?!\d|[a-z])/i) : null;
	const unscoped = standalone ?? arcNumber;
	return !unscoped || [...slots.map((s) => s.episode), ...absolute].includes(Number(unscoped[1]));
}
