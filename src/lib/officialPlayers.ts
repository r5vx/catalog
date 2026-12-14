/**
 * Sources whose films played only in their own player (NFB, ARTE).
 * Since Patch 80 both play in Catalog's own player: NFB via a hidden window (like Rive/Movy),
 * ARTE from its player API's HLS streams. The module stays for any source that ever needs
 * this again.
 */
type Player = {
	source: string;
	player: string;
	page: string;
};

export function officialPlayer(_shareKey: string | null | undefined): Player | null {
	return null;
}

export const OWN_PLAYER_SOURCES: string[] = [];

export function officialPlayerAt(url: string, at: number): string {
	const address = new URL(url);
	const start = Math.floor(at);
	if (start > 0) address.searchParams.set('start', String(start));
	return address.href;
}

export const isOfficialPlayer = (_url: string) => false;
