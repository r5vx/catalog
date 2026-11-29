import { currentProfile } from '$lib/server/profile';
import { cachedTwitchWall } from '$lib/server/twitchWall';

export const load = () => ({ profile: currentProfile(), thumbs: cachedTwitchWall() });
