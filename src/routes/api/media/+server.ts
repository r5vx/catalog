import { json, error } from '@sveltejs/kit';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataDir } from '$lib/server/db';
import { PICTURE_MOST, VIDEO_MOST } from '$lib/keepPicture';
import { isPictureKind, ONLY_RECENT, rememberPicture, sameAsRecent } from '$lib/server/recentPictures';
import type { RequestHandler } from './$types';

const mediaDir = join(dataDir, 'media');

const ALLOWED = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg']);
/** Videos, only for a moving background (Settings → Personalization → Background). */
const VIDEOS = new Set(['.mp4', '.webm']);

/** Store an image dropped or pasted into a note, or picked for a spot of its own (`kind`: a background, a logo…), and hand back its address. */
export const POST: RequestHandler = async ({ request }) => {
	const form = await request.formData();
	const file = form.get('file');

	if (!(file instanceof File)) error(400, 'No image supplied.');
	const ext = (extname(file.name) || '.png').toLowerCase();
	const video = VIDEOS.has(ext) && form.get('video') === '1';
	if (!ALLOWED.has(ext) && !video) error(415, `${ext} images aren't supported.`);
	if (video && file.size > VIDEO_MOST) error(413, 'That video is larger than 60 MB.');
	if (!video && file.size > PICTURE_MOST) error(413, 'That picture is larger than 20 MB.');

	const bytes = Buffer.from(await file.arrayBuffer());
	const said = form.get('kind');
	const kind = isPictureKind(said) ? said : null;
	const before = kind && sameAsRecent(kind, bytes);
	if (before) {
		rememberPicture(kind, before);
		return json({ url: before });
	}

	mkdirSync(mediaDir, { recursive: true });

	const name = `${kind === 'avatar' || kind === 'banner' ? ONLY_RECENT : ''}${Date.now().toString(36)}-${randomBytes(6).toString('hex')}${ext}`;
	writeFileSync(join(mediaDir, name), bytes);
	if (kind) rememberPicture(kind, `/media/${name}`);

	return json({ url: `/media/${name}` });
};
