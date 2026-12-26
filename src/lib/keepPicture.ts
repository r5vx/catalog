const MB = 1024 * 1024;
export const PICTURE_MOST = 20 * MB;
/** Videos are only for a moving background: the server takes 64 MB a request. */
export const VIDEO_MOST = 60 * MB;

/** What a picture is for: each has its own list of the last ones used (src/lib/server/recentPictures.ts). `page` is a profile's background. */
export const PICTURE_KINDS = ['background', 'logo', 'icon', 'avatar', 'banner', 'page'] as const;
export type PictureKind = (typeof PICTURE_KINDS)[number];

/** One picked before, as the file it was, to go through the same steps as one just chosen. */
export async function pictureFile(url: string): Promise<File | null> {
	const picture = await fetch(url).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
	return picture && new File([picture], url.split('/').pop() ?? 'picture', { type: picture.type });
}

/** A picture kept on this computer (/api/media): its address, or why it couldn't be. `kind`: what it's for, so it can be picked again later; a background may be a video too. */
export async function keepPicture(file: File, kind?: PictureKind): Promise<{ url: string; problem: string }> {
	const video = kind === 'background' && /\.(mp4|webm)$/i.test(file.name);
	// Too large is said without sending it.
	if (file.size > (video ? VIDEO_MOST : PICTURE_MOST)) return { url: '', problem: video ? 'That video is larger than 60 MB.' : 'That picture is larger than 20 MB.' };
	const body = new FormData();
	body.set('file', file);
	if (kind) body.set('kind', kind);
	if (video) body.set('video', '1');
	const answer = await fetch('/api/media', { method: 'POST', body }).catch(() => null);
	const said = await answer?.json().catch(() => null);
	return answer?.ok && said?.url ? { url: said.url, problem: '' } : { url: '', problem: said?.message ?? "That picture couldn't be kept." };
}
