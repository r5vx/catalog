/**
 * A profile song's square album cover, asked of the computer once per song per page
 * (/api/profile-song/cover). '' when none was found: the player keeps the YouTube picture.
 */
const asked = new Map<string, Promise<string>>();

export function isAlbumCover(url: string | undefined): boolean {
	return /mzstatic\.com\//.test(url ?? '');
}

export function coverFor(title: string, artist: string): Promise<string> {
	const key = `${title}\n${artist}`;
	let found = asked.get(key);
	if (!found) {
		found = fetch(`/api/profile-song/cover?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => (typeof j?.cover === 'string' ? j.cover : ''))
			.catch(() => '');
		asked.set(key, found);
	}
	return found;
}
