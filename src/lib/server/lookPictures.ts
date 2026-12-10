import { isOwnPicture } from '$lib/background';
import { LOOK_PICTURE_KINDS, type LookPictureKind } from '$lib/lookPictures';
import { readSettings, updateSettings, type Settings } from './settings';

/**
 * Which of this computer's look pictures (background, picture logo) are on the meeting point for
 * friends' "Try their look" (src/lib/lookPictures.ts): the file that went up and the number the
 * meeting point gave it for each account. Kept in the setting `onlineLookPictures`. The upload
 * itself is in online.ts (uploadLookPicture); the page makes the smaller copy (root layout).
 */
export type SentLookPictures = Partial<Record<LookPictureKind, { file: string; revs: Record<string, number> }>>;

export function sentLookPictures(settings: Settings = readSettings()): SentLookPictures {
	try {
		const parsed = JSON.parse(settings.onlineLookPictures || '{}') as SentLookPictures;
		const out: SentLookPictures = {};
		for (const kind of LOOK_PICTURE_KINDS) {
			const one = parsed[kind];
			if (one && typeof one.file === 'string' && one.revs && typeof one.revs === 'object') out[kind] = { file: one.file, revs: one.revs };
		}
		return out;
	} catch {
		return {};
	}
}

export function saveSentLookPictures(sent: SentLookPictures): void {
	updateSettings({ onlineLookPictures: Object.keys(sent).length ? JSON.stringify(sent) : undefined });
}

/** The picture each kind uses now ("/media/…"), or '' for none. */
export function ownLookPictureFile(kind: LookPictureKind, settings: Settings = readSettings()): string {
	if (kind === 'background') return isOwnPicture(settings.backgroundImage ?? '') ? settings.backgroundImage! : '';
	return settings.logoKind === 'picture' && isOwnPicture(settings.logoImage ?? '') ? settings.logoImage! : '';
}

/** The pictures that still need a copy sent up: picked, and not the one that went up last. */
export function lookPicturesToShare(settings: Settings = readSettings()): { kind: LookPictureKind; file: string }[] {
	const sent = sentLookPictures(settings);
	return LOOK_PICTURE_KINDS.map((kind) => ({ kind, file: ownLookPictureFile(kind, settings) })).filter(({ kind, file }) => file && sent[kind]?.file !== file);
}
