/**
 * OMDb's awards sentence ("Won 2 Oscars. 47 wins & 93 nominations total", "Nominated for 1 BAFTA Award10 wins & 42
 * nominations total") as "Won 2 Oscars · 47 awards · 93 nominations": short parts that translate, without its slips.
 * '' when it names none (one only says "See the Top 250 TV shows as rated by IMDb users").
 */
export function awardsLine(sentence: string | null | undefined): string {
	const count = (words: RegExp) => Number(sentence?.match(words)?.[1] ?? 0);
	const some = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
	const top = sentence?.match(/(Won|Nominated for) (\d+) (Oscar|Primetime Emmy|BAFTA|Golden Globe)/);
	return [
		top ? `${top[1]} ${some(Number(top[2]), top[3])}` : '',
		some(count(/(\d+) wins?\b/), 'award'),
		some(count(/(\d+) nominations?\b/), 'nomination')
	].filter(Boolean).join(' · ');
}
