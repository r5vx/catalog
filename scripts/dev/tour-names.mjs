// Loaded in front of the server for `page-tour.mjs --names`: every title and person in TMDB's answers goes into the file
// CATALOG_NAMES, a line each.
import { appendFileSync } from 'node:fs';

const known = new Set();
/** Said in the language's own words, so not names: genres, countries, languages, "Season 2", "Episode 5". */
const WORDS = /^(genres|genre_ids|keywords|spoken_languages|production_countries|translations|images|results_types)$/;
const NUMBERED = /^((Season|Episode|Chapter|Part|Volume) \d+|Specials)$/i;

function collect(part) {
	if (Array.isArray(part)) return part.forEach(collect);
	if (!part || typeof part !== 'object') return;
	for (const [key, value] of Object.entries(part)) {
		if (WORDS.test(key)) continue;
		if (typeof value !== 'string') collect(value);
		else if (/^(title|name|original_title|original_name|character|author)$/.test(key) && /\p{L}{2}/u.test(value) && value.length < 110 && !NUMBERED.test(value) && !known.has(value)) {
			known.add(value);
			appendFileSync(process.env.CATALOG_NAMES, `${value.replace(/\s+/g, ' ').trim()}\n`);
		}
	}
}

const asked = globalThis.fetch;
globalThis.fetch = async (input, init) => {
	const answer = await asked(input, init);
	if (!String(input.url ?? input).includes('api.themoviedb.org')) return answer;
	const text = await answer.text();
	try {
		collect(JSON.parse(text));
	} catch {}
	return new Response(text, { status: answer.status, headers: answer.headers });
};
