// One-off: each replay channel's YouTube id (UC…), for its newest-uploads feed (sources/newReplays.ts).
// Takes one known video per channel from the replay lists and reads the channel id from its page.
// Run: node scripts/dev/replay-channel-ids.mjs  → writes src/lib/server/sources/replay-channels.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const dir = new URL('../../src/lib/server/sources/', import.meta.url);
const replays = JSON.parse(readFileSync(new URL('../../data/sports-replays.json', import.meta.url)));
const works = JSON.parse(readFileSync(new URL('official-works.json', dir))).filter((w) => w.type === 'replay');
const src = readFileSync(new URL('replayRules.ts', dir), 'utf8');
const groups = src.slice(src.indexOf('export const CHANNEL_GROUPS'), src.indexOf('export const sports ='));
const names = [...groups.matchAll(/'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1].replace(/\\'/g, "'")).filter((n) => !/^(other|soccer|football|basketball|baseball|hockey|tennis|fighting|motorsport|cricket|golf|rugby|esports|olympics|darts|pool|chess|poker|sailing|action|shooting|robots|pickleball|badminton)$/.test(n));
const outFile = new URL('replay-channels.json', dir);
const out = existsSync(outFile) ? JSON.parse(readFileSync(outFile)) : {};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
for (const name of [...new Set(names)]) {
	if (out[name]) continue;
	const videos = [...replays.filter((r) => r.channel === name), ...works.filter((w) => w.channel === name)].map((r) => r.videoId).slice(-6);
	for (const v of videos.reverse()) {
		try {
			const html = await (await fetch(`https://www.youtube.com/watch?v=${v}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } })).text();
			const id = html.match(/"channelId":"(UC[\w-]{22})"/)?.[1];
			if (id) { out[name] = id; break; }
		} catch {}
		await new Promise((r) => setTimeout(r, 400));
	}
	console.log(name.padEnd(45), out[name] ?? `NOT FOUND (${videos.length} videos)`);
	await new Promise((r) => setTimeout(r, 300));
}
writeFileSync(outFile, JSON.stringify(Object.fromEntries(Object.entries(out).sort()), null, '\t') + '\n');
console.log(Object.keys(out).length, 'channels');
