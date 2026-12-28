/**
 * Whether a friend's title is anime, for friends whose Catalog only says "film" or "show" (before
 * 2026-11-17): anything from AniList, or a TMDB show that's Japanese and animated. Asked of TMDB
 * once a title, kept a month. Used by their library's Anime tab and their best rated anime.
 */
import { isAnimeKey } from './animeFilm';

export const isFriendAnime = async (key: string): Promise<boolean> => /^(anilist|tmdb:tv):/.test(key) && isAnimeKey(key);
