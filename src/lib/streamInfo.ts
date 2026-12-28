/**
 * What the player's Stream info shows. The raw debug line (Showbox's provider chatter included)
 * stays in the player for problem reports and the owner's logs; on screen it is noise: the
 * signed-in player page answering "please login", the cookie names, the download endpoint's JSON,
 * the same fatal error three times. This keeps the player's own notes and one clean line of each.
 */
const PROVIDER_NOISE = /^(?:vi:|ck:|bw-player:|bw:|net:|e-player\b|player\s*(?:err\b|\d+|:)|dl\s*(?:err\b|\d+|:)|probe\b|found master at|media playlist,|no master found|account \d+|hd:)/i;

export function streamInfoText(raw: string): string {
	if (!raw) return '';
	const segments = raw.split(' | ').map((s) => s.trim()).filter(Boolean);
	const hasHls = segments.some((s) => s.startsWith('hls: '));
	const seen = new Set<string>();
	const kept: string[] = [];
	for (const segment of segments) {
		if (PROVIDER_NOISE.test(segment)) continue;
		// The master's level list says the same as hls.js's own line, once the manifest is parsed.
		if (hasHls && segment.startsWith('master (')) continue;
		// The same note twice (a copy's debug carried over, a fatal error repeated) says nothing more.
		if (seen.has(segment)) continue;
		seen.add(segment);
		kept.push(segment);
	}
	return kept.join(' | ');
}
