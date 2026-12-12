import { clampTo, DEFAULT_DIM, MAX_BLUR, MAX_DIM, type Background } from './background';
import { fitFrom } from './pictureFit';
import { LOGO_MOVE_MOST, LOGO_SIZE, LOGO_WORDS_MOST, type Logo } from './logo';

/**
 * The pictures in someone's look (owner, 2026-12-10: "if they have custom png/art it also gets
 * those"): the background behind the pages and a picture logo. They live on that person's
 * computer, so a smaller copy goes up to the meeting point once per new picture
 * (src/lib/server/lookPictures.ts) and friends' "Try their look" shows it from there.
 *
 * In `appLook` they travel as `background` (its rev and how it's faded, blurred, placed) and `logo`
 * (kind, words, dot, size, place, and the picture's rev). A friend whose Catalog sends `logo`
 * sends everything, so no `background` there means none at all.
 */
export type LookPictureKind = 'background' | 'logo';
export const LOOK_PICTURE_KINDS: LookPictureKind[] = ['background', 'logo'];

/** The longest picture (as a data: address) the meeting point keeps, the same as a banner. */
export const LOOK_PICTURE_MOST = 700_000;
export const LOOK_PICTURE_DATA = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

export type SharedBackground = { rev: number; dim: number; blur: number; fit: { x: number; y: number; zoom: number } };
export type SharedLogo = { kind: Logo['kind']; words: string; dot: string; size: number; x: number; y: number; rev?: number };

const ACCOUNT = /^[A-Z0-9]{16}$/;
const within = (value: unknown, low: number, high: number, fallback: number) => {
	const n = Math.round(Number(value));
	return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
};
const rev = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

/** A friend's look picture, through this Catalog (src/routes/api/online/look-picture/[id]/[kind]). */
export const lookPictureUrl = (account: string, kind: LookPictureKind, version: number) => `/api/online/look-picture/${account}/${kind}?v=${version}`;

/** A sent background, kept to what it should be, or null. */
export function sharedBackgroundFrom(value: unknown): SharedBackground | null {
	if (!value || typeof value !== 'object') return null;
	const v = value as Record<string, unknown>;
	if (!rev(v.rev)) return null;
	return { rev: rev(v.rev), dim: clampTo(v.dim ?? DEFAULT_DIM, MAX_DIM, DEFAULT_DIM), blur: clampTo(v.blur ?? 0, MAX_BLUR, 0), fit: fitFrom(v.fit ?? null) };
}

/** A sent logo, kept to what it should be, or null. */
export function sharedLogoFrom(value: unknown): SharedLogo | null {
	if (!value || typeof value !== 'object') return null;
	const v = value as Record<string, unknown>;
	const kind = v.kind === 'words' || v.kind === 'picture' || v.kind === 'cat' || v.kind === 'theme' ? v.kind : 'catalog';
	return {
		kind,
		words: typeof v.words === 'string' ? v.words.slice(0, LOGO_WORDS_MOST) : '',
		dot: typeof v.dot === 'string' && /^#[0-9a-f]{6}$/i.test(v.dot) ? v.dot.toLowerCase() : '',
		size: within(v.size, LOGO_SIZE.least, LOGO_SIZE.most, 100),
		x: within(v.x, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0),
		y: within(v.y, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0),
		...(rev(v.rev) ? { rev: rev(v.rev) } : {})
	};
}

/** A friend's background as the page draws it, or null when they have none. */
export function friendBackground(account: string, shared: SharedBackground | null): Background | null {
	if (!shared || !ACCOUNT.test(account)) return null;
	return { image: lookPictureUrl(account, 'background', shared.rev), dim: shared.dim, blur: shared.blur, fit: shared.fit };
}

/** A friend's logo as the page draws it (a picture not sent yet shows Catalog's own). */
export function friendLogo(account: string, shared: SharedLogo | null): Logo | null {
	if (!shared || !ACCOUNT.test(account)) return null;
	const picture = shared.kind === 'picture' && shared.rev ? lookPictureUrl(account, 'logo', shared.rev) : '';
	const kind = shared.kind === 'picture' ? (picture ? 'picture' : 'catalog') : shared.kind === 'words' && shared.words.trim() ? 'words' : 'catalog';
	return { kind, words: shared.words, image: picture, dot: shared.dot, size: shared.size, x: shared.x, y: shared.y };
}

/**
 * The picture drawn smaller until it fits what the meeting point keeps (browser only). A
 * background becomes a JPEG at most 1920 px across, a logo keeps its see-through parts (PNG, or
 * WebP when that's smaller). Null when it can't be read or never gets small enough.
 */
export async function shrinkForSharing(src: string, kind: LookPictureKind): Promise<string | null> {
	const picture = new Image();
	picture.src = src;
	try {
		await picture.decode();
	} catch {
		return null;
	}
	const steps = kind === 'background' ? [1920, 1600, 1280, 960] : [640, 480, 320];
	for (const longest of steps) {
		const scale = Math.min(1, longest / Math.max(picture.naturalWidth, picture.naturalHeight, 1));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
		canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
		const tries = kind === 'background' ? [canvas.toDataURL('image/jpeg', 0.82), canvas.toDataURL('image/jpeg', 0.7)] : [canvas.toDataURL('image/png'), canvas.toDataURL('image/webp', 0.9)];
		const fits = tries.filter((one) => one.length <= LOOK_PICTURE_MOST && LOOK_PICTURE_DATA.test(one)).sort((a, b) => a.length - b.length)[0];
		if (fits) return fits;
	}
	return null;
}
