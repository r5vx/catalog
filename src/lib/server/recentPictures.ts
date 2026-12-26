/**
 * The last pictures picked for each spot (the background, the logo, the app icon, a profile's picture, banner and page
 * background), so one taken away can be picked again without looking for its file (owner, 2026-12-25). Only their
 * "/media/…" addresses are kept, in the settings; a profile's own pictures are that profile's alone.
 */
import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isOwnPicture } from '$lib/background';
import { PICTURE_KINDS, type PictureKind } from '$lib/keepPicture';
import { appIconFrom } from '$lib/logo';
import { dataDir } from './db';
import { currentProfile } from './profile';
import { readSettings, updateSettings } from './settings';

const MOST = 8;
/** A file that's only here to be picked again (a profile picture itself is a small copy, kept online): gone once it's off the list. */
export const ONLY_RECENT = 'recent-';

export const isPictureKind = (value: unknown): value is PictureKind => PICTURE_KINDS.includes(value as PictureKind);
const fileOf = (url: string) => join(dataDir, 'media', basename(url));
/** The look belongs to this computer, a profile's pictures to the profile. */
const spot = (kind: PictureKind) => (kind === 'avatar' || kind === 'banner' || kind === 'page' ? `${kind}:${currentProfile()}` : kind);

function lists(): Record<string, string[]> {
	try {
		const kept = JSON.parse(readSettings().recentPictures ?? '{}') as Record<string, unknown>;
		return Object.fromEntries(Object.entries(kept).map(([key, urls]) => [key, Array.isArray(urls) ? urls.filter((url): url is string => typeof url === 'string' && isOwnPicture(url)) : []]));
	} catch {
		return {};
	}
}

function keep(kind: PictureKind, urls: string[]) {
	const all = lists();
	const before = all[spot(kind)] ?? [];
	all[spot(kind)] = urls.slice(0, MOST);
	updateSettings({ recentPictures: JSON.stringify(all) });
	const used = new Set(Object.values(all).flat());
	for (const url of [...before, ...urls]) {
		if (used.has(url) || !basename(url).startsWith(ONLY_RECENT)) continue;
		try {
			unlinkSync(fileOf(url));
		} catch {}
	}
}

/** Newest first, without any whose file is gone. */
export const recentPictures = (kind: PictureKind) => (lists()[spot(kind)] ?? []).filter((url) => existsSync(fileOf(url)));

export function rememberPicture(kind: PictureKind, url: string) {
	if (isOwnPicture(url)) keep(kind, [url, ...recentPictures(kind).filter((one) => one !== url)]);
}
export const forgetPicture = (kind: PictureKind, url: string) => keep(kind, recentPictures(kind).filter((one) => one !== url));

/** The very same picture, picked before: it isn't kept twice. */
export function sameAsRecent(kind: PictureKind, bytes: Buffer): string | undefined {
	return recentPictures(kind).find((url) => {
		try {
			return statSync(fileOf(url)).size === bytes.length && readFileSync(fileOf(url)).equals(bytes);
		} catch {
			return false;
		}
	});
}

/** Before the look changes: what it has now goes on the lists, for pictures picked before there were any. */
export function rememberLook() {
	const { backgroundImage, logoImage, appIcon } = readSettings();
	for (const [kind, url] of [['background', backgroundImage], ['logo', logoImage], ['icon', appIconFrom(appIcon).image]] as const) {
		if (url && !recentPictures(kind).includes(url)) rememberPicture(kind, url);
	}
}
