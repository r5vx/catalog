import { THEME_PACK_VALUES } from '$lib/themePacks';
import { json } from '@sveltejs/kit';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isHexColour } from '$lib/accent';
import { clampTo, DEFAULT_DIM, MAX_BLUR, MAX_DIM } from '$lib/background';
import { LOGO_MOVE_MOST, LOGO_SIZE, LOGO_WORDS_MOST } from '$lib/logo';
import { fitFrom, isDefaultFit } from '$lib/pictureFit';
import type { LookPictureKind } from '$lib/lookPictures';
import { dataDir } from '$lib/server/db';
import { cloudPicture } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { rememberLook } from '$lib/server/recentPictures';
import { readSettings, updateSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

const VALID_THEMES = new Set(['', 'light', 'dark', 'black', 'midnight', 'forest', 'grape', 'sepia', 'custom', ...THEME_PACK_VALUES]);
const EXTENSION: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

/** A friend's background or logo picture, kept in this computer's pictures folder like one picked here. */
async function copyFriendPicture(account: string, kind: LookPictureKind): Promise<string | null> {
	const picture = await cloudPicture(account, kind, currentProfile());
	const ext = picture ? EXTENSION[picture.type] : undefined;
	if (!picture || !ext) return null;
	const folder = join(dataDir, 'media');
	mkdirSync(folder, { recursive: true });
	const name = `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}${ext}`;
	writeFileSync(join(folder, name), Buffer.from(picture.bytes));
	return `/media/${name}`;
}

const whole = (value: unknown, low: number, high: number, fallback: number) => {
	const n = Math.round(Number(value));
	return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
};

/**
 * Applies a previewed friend's personalization look (theme, accent, customTheme, look) as your own,
 * and their background and logo when their Catalog sent them (`background: null` = they have none).
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null) as {
		theme?: string;
		accent?: string;
		customTheme?: Record<string, string> | null;
		look?: Record<string, unknown> | null;
		titleBar?: boolean;
		titleBarColor?: string | null;
		ownerId?: string;
		background?: { dim?: number; blur?: number; fit?: unknown } | null;
		logo?: { kind?: string; words?: string; dot?: string; size?: number; x?: number; y?: number } | null;
	} | null;
	if (!body || typeof body !== 'object') return json({ ok: false }, { status: 400 });

	const patch: Record<string, string | undefined> = {};
	if (typeof body.theme === 'string' && VALID_THEMES.has(body.theme)) {
		patch.theme = body.theme || undefined;
	}
	if (typeof body.accent === 'string' && isHexColour(body.accent)) {
		patch.accentColor = body.accent.toLowerCase();
	}
	if (body.customTheme && typeof body.customTheme === 'object') {
		patch.customTheme = JSON.stringify(body.customTheme);
	}
	if (typeof body.titleBar === 'boolean') patch.titleBar = body.titleBar ? '1' : '0';
	if (body.titleBarColor === null || body.titleBarColor === '') patch.titleBarColor = undefined;
	else if (typeof body.titleBarColor === 'string' && /^#[0-9a-f]{6}$/i.test(body.titleBarColor)) patch.titleBarColor = body.titleBarColor.toLowerCase();
	if (body.look && typeof body.look === 'object') {
		const prev = readSettings().look;
		let merged: Record<string, unknown> = {};
		try {
			if (prev) merged = JSON.parse(prev);
		} catch {}
		// A friend's look can't send their computer-local font files, or point this one at a path.
		// Keep this computer's own font list and fall back to the usual heading/text for custom picks.
		const incoming = { ...body.look };
		delete incoming.customFonts;
		for (const key of ['heading', 'body']) {
			if (typeof incoming[key] === 'string' && incoming[key].startsWith('custom:')) incoming[key] = '';
		}
		patch.look = JSON.stringify({ ...merged, ...incoming });
	}

	const owner = typeof body.ownerId === 'string' && /^[A-Z0-9]{16}$/.test(body.ownerId) ? body.ownerId : '';
	if (owner && body.background === null) {
		Object.assign(patch, { backgroundImage: undefined, backgroundDim: undefined, backgroundBlur: undefined, backgroundFit: undefined });
	} else if (owner && body.background && typeof body.background === 'object') {
		const image = await copyFriendPicture(owner, 'background');
		if (image) {
			const fit = fitFrom(body.background.fit ?? null);
			Object.assign(patch, {
				backgroundImage: image,
				backgroundDim: String(clampTo(body.background.dim ?? DEFAULT_DIM, MAX_DIM, DEFAULT_DIM)),
				backgroundBlur: String(clampTo(body.background.blur ?? 0, MAX_BLUR, 0)),
				backgroundFit: isDefaultFit(fit) ? undefined : JSON.stringify(fit)
			});
		}
	}
	if (owner && body.logo !== undefined) {
		const logo = body.logo ?? { kind: 'catalog' };
		const image = logo.kind === 'picture' ? await copyFriendPicture(owner, 'logo') : null;
		const words = typeof logo.words === 'string' ? logo.words.slice(0, LOGO_WORDS_MOST) : '';
		const kind = logo.kind === 'picture' && image ? 'picture' : logo.kind === 'words' && words.trim() ? 'words' : logo.kind === 'cat' || logo.kind === 'theme' ? logo.kind : '';
		const size = whole(logo.size, LOGO_SIZE.least, LOGO_SIZE.most, 100);
		const x = whole(logo.x, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0);
		const y = whole(logo.y, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0);
		Object.assign(patch, {
			logoKind: kind || undefined,
			logoWords: kind === 'words' ? words : undefined,
			logoDot: typeof logo.dot === 'string' && isHexColour(logo.dot) ? logo.dot : undefined,
			...(image ? { logoImage: image } : {}),
			logoSize: size !== 100 ? String(size) : undefined,
			logoX: x ? String(x) : undefined,
			logoY: y ? String(y) : undefined
		});
	}

	rememberLook();
	updateSettings(patch);
	return json({ ok: true });
};
