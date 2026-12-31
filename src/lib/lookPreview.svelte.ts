import { browser } from '$app/environment';
import type { Background } from './background';
import { customThemeFrom, type CustomTheme } from './customTheme';
import type { Logo } from './logo';
import { lookFrom, type Look } from './look';

export type PreviewedLook = {
	ownerName: string;
	/** Their online account, for copying their pictures on Keep this look. */
	ownerId?: string;
	note?: string;
	theme?: string;
	accent?: string;
	customTheme?: CustomTheme | null;
	look?: Partial<Look> | null;
	titleBar?: boolean;
	titleBarColor?: string;
	/** Their background and logo (src/lib/lookPictures.ts): null = none; left out = their Catalog doesn't send them, yours shows. */
	background?: Background | null;
	logo?: Logo | null;
};

const KEY = 'catalog:look-preview';

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * What a previewed look may carry: a friend's shared look is untrusted data (it may be old, hand
 * edited, or malformed), so every part is checked here before the page applies it.
 */
function sanitize(value: PreviewedLook): PreviewedLook {
	const out: PreviewedLook = { ownerName: value.ownerName };
	if (typeof value.ownerId === 'string') out.ownerId = value.ownerId;
	if (typeof value.note === 'string') out.note = value.note;
	if (typeof value.theme === 'string' && value.theme.length <= 24) out.theme = value.theme;
	if (typeof value.accent === 'string' && HEX.test(value.accent)) out.accent = value.accent;
	if ('customTheme' in value) out.customTheme = value.customTheme == null ? null : customThemeFrom(value.customTheme);
	if ('look' in value) out.look = value.look == null ? null : lookFrom(value.look);
	if (typeof value.titleBar === 'boolean') out.titleBar = value.titleBar;
	if (typeof value.titleBarColor === 'string' && HEX.test(value.titleBarColor)) out.titleBarColor = value.titleBarColor;
	if (value.background !== undefined) out.background = value.background;
	if (value.logo !== undefined) out.logo = value.logo;
	return out;
}

function loadInitial(): PreviewedLook | null {
	if (!browser) return null;
	try {
		const raw = sessionStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as PreviewedLook;
		return parsed && typeof parsed.ownerName === 'string' ? sanitize(parsed) : null;
	} catch {
		return null;
	}
}

let active = $state<PreviewedLook | null>(loadInitial());

export const lookPreview = {
	get current(): PreviewedLook | null {
		return active;
	},
	start(next: PreviewedLook) {
		const clean = sanitize(next);
		active = clean;
		if (browser) {
			try {
				sessionStorage.setItem(KEY, JSON.stringify(clean));
			} catch {}
		}
	},
	clear() {
		active = null;
		if (browser) {
			try {
				sessionStorage.removeItem(KEY);
			} catch {}
		}
	}
};
