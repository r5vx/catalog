/**
 * Picks each kind of skip part from the timing databases, given what each answered for this
 * copy. Pure, so the Bleach S7E11 case (two different cuts on KickAssAnime) is checked directly:
 *   - Anime Skip and AniSkip are cut-aware; Anime Skip wins ties with AniSkip because its
 *     intro/recap/credits stamps follow the preview boundary rather than an overlong ending.
 *   - IntroDB doesn't say which cut its times are for. When Anime Skip knows this episode but
 *     only at another length (Anime Skip's own cut check), IntroDB's times are for that other
 *     cut too and are dropped, letting Catalog's own sound comparison find this copy's parts.
 *   - TheIntroDB has a cut check of its own, so its matched segments may still be used.
 */

export type ChooserSegment = { type: 'intro' | 'recap' | 'credits'; start: number; end: number; mixed?: boolean; votes?: number };
export type ChooserInput = {
	aniSkip: ChooserSegment[];
	animeSkip: ChooserSegment[];
	introDb: ChooserSegment[];
	theIntroDb: { segments: ChooserSegment[]; otherCut: boolean };
	mixedKinds: ChooserSegment['type'][];
	/** 'other': Anime Skip knows this episode, but only for a copy of another length. */
	animeSkipCut: 'match' | 'other' | 'none';
	duration: number;
};

/** What an AniSkip or Anime Skip part counts as against IntroDB/TheIntroDB's sender counts. */
export const ANIME_VOTES = 5;

export type AnimeSkipStamp = { at: number; type: { name: string } | null };

/** Which of Anime Skip's kinds of part Catalog can skip ("Canon", "Preview", "Title Card"… aren't). */
export function animeSkipKind(name: string): ChooserSegment['type'] | null {
	if (/intro/i.test(name)) return 'intro';
	if (/credits/i.test(name)) return 'credits';
	if (/recap/i.test(name)) return 'recap';
	return null;
}

/**
 * Anime Skip's stamps for one episode as intro/recap/credits parts: one per kind, ending where
 * the next stamp of another kind begins. A duplicate stamp of the same kind (a plain "Credits"
 * and a "Mixed Credits" a moment apart) belongs to that one part: it keeps the mixed mark and the
 * part runs on to the next other kind (taking the first stamp's end there would cut it short).
 */
export function animeSkipParts(stamps: AnimeSkipStamp[], baseDuration: number | null | undefined, duration = 0): ChooserSegment[] {
	const sorted = [...stamps].sort((a, b) => a.at - b.at);
	const segments: ChooserSegment[] = [];
	const fallbackEnd = baseDuration || duration;
	sorted.forEach((stamp, i) => {
		const name = stamp.type?.name ?? '';
		const type = animeSkipKind(name);
		if (!type) return;
		let mixed = /mixed/i.test(name);
		const existing = segments.find((s) => s.type === type);
		if (existing) {
			if (mixed) existing.mixed = true;
			return;
		}
		let end = fallbackEnd;
		for (let j = i + 1; j < sorted.length; j++) {
			const nextName = sorted[j].type?.name ?? '';
			if (animeSkipKind(nextName) !== type) {
				end = sorted[j].at;
				break;
			}
			if (/mixed/i.test(nextName)) mixed = true;
		}
		if (end - stamp.at >= 5) segments.push({ type, start: stamp.at, end, ...(mixed ? { mixed: true } : {}) });
	});
	return segments;
}

export function chooseSkipSegments(input: ChooserInput): ChooserSegment[] {
	const { aniSkip, animeSkip, introDb, theIntroDb, mixedKinds, animeSkipCut, duration } = input;
	const crowd = [
		...(theIntroDb.otherCut ? [] : theIntroDb.segments),
		...(theIntroDb.otherCut || animeSkipCut === 'other' ? [] : introDb)
	];
	const anime = [...animeSkip, ...aniSkip].map((s) => ({ ...s, votes: s.votes ?? ANIME_VOTES }));
	// (sort keeps the order of equals, so Anime Skip is first on a tie.)
	const all = [...anime, ...crowd].sort((a, b) => (b.votes ?? 1) - (a.votes ?? 1));
	const segments: ChooserSegment[] = [];
	for (const s of all) if (!segments.some((t) => t.type === s.type)) segments.push({ ...s });
	// Story over the song, by any of them (Anime Skip in any cut of the episode), wins.
	for (const s of segments) {
		const overlapping = all.some((o) => o.mixed && o.type === s.type && o.start < s.end && s.start < o.end);
		if (overlapping || mixedKinds.includes(s.type)) s.mixed = true;
	}
	return segments
		.map(({ votes: _, ...s }) => ({ ...s, end: Math.min(s.end, duration) }))
		.sort((a, b) => a.start - b.start);
}
