import { json, error } from '@sveltejs/kit';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataDir } from '$lib/server/db';
import type { RequestHandler } from './$types';

const FONTS_DIR = join(dataDir, 'fonts');
const MAX_BYTES = 20 * 1024 * 1024;

/** The real format, from the font's own bytes rather than its file extension. */
function fontKind(bytes: Buffer): '.ttf' | '.otf' | '.woff' | '.woff2' | null {
	const sig = bytes.subarray(0, 4).toString('latin1');
	if (sig === 'wOF2') return '.woff2';
	if (sig === 'wOFF') return '.woff';
	if (sig === 'OTTO') return '.otf';
	if (sig === 'true' || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return '.ttf';
	return null;
}

/** Add a font file chosen in Settings → Personalization. The metadata is kept with the look. */
export const POST: RequestHandler = async ({ request }) => {
	const form = await request.formData();
	const file = form.get('file');
	if (!(file instanceof File)) error(400, 'No font supplied.');
	if (file.size === 0) error(400, 'That font file is empty.');
	if (file.size > MAX_BYTES) error(413, 'That font is larger than 20 MB.');

	const bytes = Buffer.from(await file.arrayBuffer());
	const ext = fontKind(bytes);
	if (!ext) error(415, 'That file is not a TTF, OTF, WOFF or WOFF2 font.');

	const id = randomBytes(6).toString('hex');
	const stored = id + ext;
	mkdirSync(FONTS_DIR, { recursive: true });
	writeFileSync(join(FONTS_DIR, stored), bytes);
	const label =
		basename(file.name || '')
			.replace(/\.[^.]+$/, '')
			.replace(/[\u0000-\u001f\u007f]/g, '')
			.trim()
			.slice(0, 60) || 'Custom font';
	return json({ font: { id, label, file: stored } });
};

/** Forget a font no longer in the look. Unknown or already-removed files are harmless. */
export const DELETE: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { file?: unknown } | null;
	const file = typeof body?.file === 'string' ? body.file : '';
	if (!/^[a-f0-9]{12}\.(ttf|otf|woff|woff2)$/.test(file)) error(400, 'Unknown font.');
	try {
		unlinkSync(join(FONTS_DIR, file));
	} catch {}
	return json({ ok: true });
};
