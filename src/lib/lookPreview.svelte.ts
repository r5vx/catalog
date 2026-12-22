import { browser } from '$app/environment';
import type { Background } from './background';
import type { CustomTheme } from './customTheme';
import type { Logo } from './logo';
import type { Look } from './look';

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

function loadInitial(): PreviewedLook | null {
	if (!browser) return null;
	try {
		const raw = sessionStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as PreviewedLook;
		return parsed && typeof parsed.ownerName === 'string' ? parsed : null;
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
		active = next;
		if (browser) {
			try {
				sessionStorage.setItem(KEY, JSON.stringify(next));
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
