import { whatsNew } from '$lib/server/whatsnew';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ releases: whatsNew() });
