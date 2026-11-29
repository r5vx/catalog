/**
 * The moving wall behind Twitch's Open button (src/lib/Twitch.svelte): what's live on Twitch now,
 * as preview pictures from Twitch's own public directory. Kept for half an hour; nothing if Twitch
 * can't be reached (the page shows plain tiles).
 */
const KEEP = 30 * 60 * 1000;
const PICTURE = /^https:\/\/static-cdn\.jtvnw\.net\/previews-ttv\/live_user_\w+-440x248\.jpg$/;
let kept: { at: number; thumbs: string[] } | null = null;
let asking: Promise<string[]> | null = null;

export const cachedTwitchWall = () => kept?.thumbs ?? [];

export function twitchWall(): Promise<string[]> {
	if (kept && Date.now() - kept.at < KEEP) return Promise.resolve(kept.thumbs);
	asking ??= fetch('https://gql.twitch.tv/gql', {
		method: 'POST',
		headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'text/plain' },
		body: JSON.stringify({ query: '{ streams(first: 30) { edges { node { previewImageURL(width: 440, height: 248) } } } }' }),
		signal: AbortSignal.timeout(8000)
	})
		.then((r) => (r.ok ? r.json() : null))
		.then((answer) => {
			const thumbs = ((answer?.data?.streams?.edges ?? []) as { node?: { previewImageURL?: unknown } }[])
				.map((edge) => edge.node?.previewImageURL)
				.filter((url): url is string => typeof url === 'string' && PICTURE.test(url));
			if (thumbs.length) kept = { at: Date.now(), thumbs };
			return cachedTwitchWall();
		})
		.catch(() => cachedTwitchWall())
		.finally(() => { asking = null; });
	return asking;
}

