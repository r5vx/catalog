import { json } from '@sveltejs/kit';
import { listTags } from '$lib/server/db/tags';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/** Every tag in the library, for its Filter menu: asked for when the menu opens (src/lib/TagFilter.svelte). */
export const GET: RequestHandler = () => json(currentProfile() === MAIN_PROFILE ? listTags() : []);
