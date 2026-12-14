import { getOrderCache, saveOrderCache } from '$lib/server/db/queries';

/**
 * A profile song's real album cover, square, from Apple's free music search (no key). A YouTube
 * thumbnail cropped square cut the picture badly (owner, 2026-12-09, Despacito's lettering cut
 * off on the vinyl's sleeve). Kept 30 days per song; '' when nothing matched (kept a day).
 */

const DAY = 24 * 60 * 60 * 1000;

/** A YouTube title tidied for a music search: "Luis Fonsi - Despacito ft. Daddy Yankee (Official Video)" → "Luis Fonsi Despacito". */
export function searchWords(title: string, artist: string): string {
	let t = title
		.replace(/[([{【][^)\]}】]*[)\]}】]/g, ' ') // (Official Video), [Audio], (Lyrics)
		.replace(/\b(ft|feat|featuring)\.?\s.*$/i, ' ')
		.replace(/\|.*$/, ' ')
		.replace(/\b(official|music|lyric|lyrics|audio|video|visualizer|hd|4k|mv)\b/gi, ' ');
	const who = artist.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\bofficial\b/gi, '').trim();
	t = t.replace(/\s+-\s+/g, ' ');
	const words = `${t.toLowerCase().includes(who.toLowerCase()) ? '' : who} ${t}`;
	return words.replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

type Found = { artistName?: string; trackName?: string; artworkUrl100?: string };

const words = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 1));

export async function songCover(title: string, artist: string): Promise<string> {
	const term = searchWords(title, artist);
	if (term.length < 2) return '';
	const key = `song-cover|${term.toLowerCase()}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < (kept.value ? 30 * DAY : DAY)) return String(kept.value ?? '');
	let cover = '';
	try {
		const r = await fetch(`https://itunes.apple.com/search?entity=song&limit=8&term=${encodeURIComponent(term)}`, { signal: AbortSignal.timeout(6000) });
		// (Busy or refusing: the cover there was, not none for a day.)
		if (!r.ok) return String(kept?.value ?? '');
		const results = ((await r.json()) as { results?: Found[] }).results ?? [];
		const want = words(term);
		// The result sharing the most words with the title and artist; the first of equals.
		let best: Found | null = null;
		let bestScore = 0;
		for (const f of results) {
			if (!f.artworkUrl100) continue;
			const have = words(`${f.artistName ?? ''} ${f.trackName ?? ''}`);
			let score = 0;
			for (const w of want) if (have.has(w)) score++;
			if (score > bestScore) { best = f; bestScore = score; }
		}
		// At least half the words, so a song with no match doesn't get someone else's cover.
		if (best?.artworkUrl100 && bestScore >= Math.max(1, Math.ceil(want.size / 2))) cover = best.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/600x600bb.$1');
	} catch {
		return String(kept?.value ?? '');
	}
	saveOrderCache(key, cover, Date.now());
	return cover;
}
