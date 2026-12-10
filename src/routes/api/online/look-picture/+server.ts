import { json } from '@sveltejs/kit';
import { LOOK_PICTURE_KINDS, type LookPictureKind } from '$lib/lookPictures';
import { uploadLookPicture } from '$lib/server/online';
import type { RequestHandler } from './$types';

/**
 * A smaller copy of this computer's background or picture logo, made by the page (root layout,
 * src/lib/lookPictures.ts shrinkForSharing), sent up for friends' "Try their look".
 * Body: { kind: 'background' | 'logo', file: '/media/…' (the picture it was made from), image: data: address }.
 */
export const POST: RequestHandler = async ({ request }) => {
	const sent = (await request.json().catch(() => null)) as { kind?: string; file?: string; image?: string } | null;
	const kind = LOOK_PICTURE_KINDS.find((one) => one === sent?.kind) as LookPictureKind | undefined;
	if (!kind || typeof sent?.file !== 'string' || typeof sent.image !== 'string') return json({ ok: false }, { status: 400 });
	return json({ ok: await uploadLookPicture(kind, sent.file, sent.image) });
};
