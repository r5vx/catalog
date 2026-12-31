import type { AniListMedia } from './anilist';
import { noteNoAnswer } from '../noAnswer';

export type AnimeNode = AniListMedia & {
	relations?: { edges: { relationType: string; node: { id: number; format: string | null } }[] } | null;
};

/**
 * AniList allows only so many requests a minute, shared by everything on this connection.
 * When it says "too many", every caller leaves it alone for as long as it asked, rather than
 * waiting and retrying (which made searches take four seconds and still fail). Search falls
 * back to TMDB, which has the anime too, until AniList is ready again.
 */
let restingUntil = 0;

export function anilistResting(): boolean {
	return Date.now() < restingUntil;
}

/** Call with AniList's 429 reply. */
export function anilistSaidWait(response: Response): void {
	const seconds = Number(response.headers.get('Retry-After') ?? '30') || 30;
	restingUntil = Date.now() + Math.min(seconds, 120) * 1000;
}

/**
 * One question to AniList: its answer, or null when it gave none (or is being left alone). Something it doesn't
 * have is null inside the answer. `patient`, for a page with nothing to show without it: told to wait a few
 * seconds only, it waits them and asks once more.
 */
export async function askAniList<T>(query: string, variables: Record<string, unknown> = {}, { ms = 10_000, patient = false } = {}): Promise<T | null> {
	if (anilistResting()) {
		noteNoAnswer('AniList');
		return null;
	}
	try {
		const response = await fetch('https://graphql.anilist.co', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(ms)
		});
		if (response.status === 429) {
			anilistSaidWait(response);
			const rest = restingUntil - Date.now();
			if (!patient || rest > 5000) {
				noteNoAnswer('AniList');
				return null;
			}
			await new Promise((done) => setTimeout(done, rest + 50));
			return await askAniList(query, variables, { ms });
		}
		// (404 is an answer too: it has no such title.)
		if (!response.ok && response.status !== 404) {
			noteNoAnswer('AniList');
			return null;
		}
		return ((await response.json()) as { data?: T | null }).data ?? null;
	} catch {
		noteNoAnswer('AniList');
		return null;
	}
}

/** Every AniList entry already seen this session, with its season links — saves asking again. */
export const animeNodes = new Map<number, AnimeNode>();

export function rememberAnime(media: AnimeNode[]): void {
	for (const m of media) if (m?.id && m.relations) animeNodes.set(m.id, m);
}
