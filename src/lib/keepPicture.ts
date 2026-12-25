const MB = 1024 * 1024;
export const PICTURE_MOST = 20 * MB;
/** Videos are only for a moving background: the server takes 64 MB a request. */
export const VIDEO_MOST = 60 * MB;

/** A picture kept on this computer (/api/media): its address, or why it couldn't be. `orVideo`: a video will do as well. */
export async function keepPicture(file: File, orVideo = false): Promise<{ url: string; problem: string }> {
	const video = orVideo && /\.(mp4|webm)$/i.test(file.name);
	// Too large is said without sending it.
	if (file.size > (video ? VIDEO_MOST : PICTURE_MOST)) return { url: '', problem: video ? 'That video is larger than 60 MB.' : 'That picture is larger than 20 MB.' };
	const body = new FormData();
	body.set('file', file);
	if (video) body.set('video', '1');
	const answer = await fetch('/api/media', { method: 'POST', body }).catch(() => null);
	const said = await answer?.json().catch(() => null);
	return answer?.ok && said?.url ? { url: said.url, problem: '' } : { url: '', problem: said?.message ?? "That picture couldn't be kept." };
}
