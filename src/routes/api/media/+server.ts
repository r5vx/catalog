import { json, error } from '@sveltejs/kit';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataDir } from '$lib/server/db';
import { PICTURE_MOST, VIDEO_MOST } from '$lib/keepPicture';
import type { RequestHandler } from './$types';

const mediaDir = join(dataDir, 'media');

const ALLOWED = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg']);
/** Videos, only for a moving background (Settings → Personalization → Background). */
const VIDEOS = new Set(['.mp4', '.webm']);

/** Store an image dropped or pasted into a note (or a background video), and hand back its address. */
export const POST: RequestHandler = async ({ request }) => {
	const form = await request.formData();
	const file = form.get('file');

	if (!(file instanceof File)) error(400, 'No image supplied.');
	const ext = (extname(file.name) || '.png').toLowerCase();
	const video = VIDEOS.has(ext) && form.get('video') === '1';
	if (!ALLOWED.has(ext) && !video) error(415, `${ext} images aren't supported.`);
	if (video && file.size > VIDEO_MOST) error(413, 'That video is larger than 60 MB.');
	if (!video && file.size > PICTURE_MOST) error(413, 'That picture is larger than 20 MB.');

	mkdirSync(mediaDir, { recursive: true });

	const name = `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}${ext}`;
	writeFileSync(join(mediaDir, name), Buffer.from(await file.arrayBuffer()));

	return json({ url: `/media/${name}` });
};
