/**
 * What a title is once it's been seen to the end: Caught up while the show is still going (more episodes to come),
 * else Completed. By TMDB's status for the show ("Returning Series", "In Production"…) or a next episode it lists;
 * anime too, as TMDB has it (found by its number, or by name, like the TV's title screens). Not known (can't ask):
 * not going, so it's Completed.
 */
import { selectedTmdbId } from '../watchType';
import { tmdbShow } from './combinedEpisodes';
import { tmdbGet } from './metadata/tmdb';

const GOING = new Set(['Returning Series', 'In Production', 'Planned', 'Pilot']);

export async function statusAtTheEnd({ title, year, sourceId }: { title: string; year: number | null; sourceId: string | null }): Promise<'caught_up' | 'completed'> {
	const byName = async () => (await tmdbShow(title, String(year ?? '')).catch(() => null)) ?? (year ? await tmdbShow(title, '').catch(() => null) : null);
	const id = sourceId?.startsWith('tv:') ? selectedTmdbId('tv', sourceId) : (await byName())?.id;
	const show = id ? await tmdbGet<{ status?: string; next_episode_to_air?: unknown }>(`/tv/${id}`).catch(() => null) : null;
	return show && (GOING.has(show.status ?? '') || show.next_episode_to_air) ? 'caught_up' : 'completed';
}
