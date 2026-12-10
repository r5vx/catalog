/**
 * The owner's own profile song is only kept in this computer's page storage (the live meeting
 * point doesn't send it back yet). These tell the computer about it, so it's saved ahead and
 * plays at once (src/lib/server/profileSongs.ts).
 */
export function tellMySong(account: string, videoId: string | undefined) {
	if (!account) return;
	void fetch('/api/profile-song/mine', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ account, videoId: videoId ?? '' })
	}).catch(() => {});
}

/** When Catalog opens: every own account's song that this computer remembers. */
export function tellAllMySongs() {
	try {
		const prefix = 'catalog:profile-extras:';
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (!key?.startsWith(prefix)) continue;
			const id = (JSON.parse(localStorage.getItem(key) ?? 'null')?.profileSong?.youtubeId as string | undefined) ?? '';
			if (id) tellMySong(key.slice(prefix.length), id);
		}
	} catch {}
}
