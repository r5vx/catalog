import assert from 'node:assert/strict';
import { subtitleEpisodeMatches } from '../../src/lib/server/subtitleEpisode.ts';

const slot = (season, episode) => ({ season, episode });
const arcs = [
	{ number: 2, name: 'Mugen Train Arc' },
	{ number: 3, name: 'Entertainment District Arc' },
	{ number: 4, name: 'Swordsmith Village Arc' }
];
const entertainment = name => subtitleEpisodeMatches(name, [slot(2, 1), slot(3, 1), slot(2, 8)],
	[27, 34], { id: 85937, season: 3, arcs });
for (const name of ['[AnimWorld] Kimetsu no Yaiba S3 - 04.ass', 'Demon_Slayer_Kimetsu_no_Yaiba_Swordsmith_Village_Arc_English_SubDub.vtt',
	'Swordsmith Village S03E01.ass', 'Kimetsu no Yaiba - Yuukaku-hen - 02.ass', 'Absolute Episode 45.srt']) {
	assert.equal(entertainment(name), false, name);
}
assert.equal(subtitleEpisodeMatches('Kimetsu no Yaiba - Yuukaku-hen - 01.srt', [slot(3, 1), slot(4, 1)],
	[38, 45], { id: 85937, season: 4, arcs }), false);
for (const name of ['S02E01.srt', 'S03E01.ass', 'S02E08.srt', 'S03E01 (S02E08).srt', 'S02E02 (S03E01).srt',
	'S03E01-E02.ass', '2x08.ass', 'Episode 34.ass', 'Absolute Episode 27.ass', 'Yuukaku-hen - 01.ass', 'English', '_BDA6B~1.ASS']) {
	assert.equal(entertainment(name), true, name);
}
assert.equal(subtitleEpisodeMatches('A Show S01E52.srt', [slot(2, 1), slot(1, 52)], [52]), true);
assert.equal(subtitleEpisodeMatches('A Show S01E53.srt', [slot(2, 1), slot(1, 52)], [52]), false);
assert.equal(subtitleEpisodeMatches('A Show 2025 1080p.eng.srt', [slot(2, 1)], [52]), true);
assert.equal(subtitleEpisodeMatches('Return Arc - 01.ass', [slot(2, 1)], [8], {
	id: 123, season: 2, arcs: [{ number: 1, name: 'Return Arc' }, { number: 2, name: 'Final Arc' }]
}), false);
console.log('PASS subtitle identity rejects contradictory coordinates and arcs; alternate numbering and unknown labels stay');
