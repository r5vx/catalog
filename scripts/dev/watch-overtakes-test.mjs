/**
 * Pressing Watch while a film's page is still being answered. The page's answer waits up to 12 s for how long each copy
 * runs, and the player used to wait behind it (4.17.0 to 4.19.1). Here the only copy never says. After a build:
 *   node scripts/dev/watch-overtakes-test.mjs <library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { offlineRun, wait } from './offline-run.mjs';

const [library, work] = process.argv.slice(2);
if (!library || !work) throw new Error('A library copy and a scratch folder, please');
mkdirSync(work, { recursive: true });
// (A length known from before isn't asked for.)
const own = join(work, 'library.db');
copyFileSync(library, own);
const db = new DatabaseSync(own);
db.exec("DELETE FROM watch_order_cache WHERE key LIKE 'copy-minutes|%' OR key LIKE 'copy-sharpness2|%'");
db.close();
const first = join(work, 'silent.mjs');
writeFileSync(first, `const real = globalThis.fetch;
globalThis.fetch = (input, init) => /archive\\.org\\/download/.test(typeof input === 'string' ? input : input.url ?? String(input))
	? new Promise((_, fail) => init?.signal?.addEventListener('abort', () => fail(init.signal.reason))) : real(input, init);
`);
let bad = 0;
const check = (what, ok, more) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} (${more})`); if (!ok) bad++; };

await offlineRun({
	library: own, work, first,
	async test(_page, base) {
		const ask = async (more, title = 'His Girl Friday') => {
			const began = Date.now();
			const answer = await fetch(`${base}/api/watch/resolve?${new URLSearchParams({ title, type: 'movie', year: '1940', nostream: '1', warm: '1', ...more })}`).then((r) => r.json());
			return { ms: Date.now() - began, files: answer.files?.length ?? 0 };
		};
		const title = ask({ preview: '1' });
		await wait(3000);
		const player = await ask({ playing: '1' });
		check('Watch is answered at once', player.files > 0 && player.ms < 3000, JSON.stringify(player));
		check("and the page's own answer still comes", (await title).files > 0, JSON.stringify(await title));
		// (The page's name for it carries the year, the player's has it beside: the same title still overtakes it.)
		const dated = ask({ preview: '1' }, 'His Girl Friday (1940)');
		await wait(3000);
		const plain = await ask({ playing: '1' });
		check('a dated page title is overtaken by the plain one', plain.files > 0 && plain.ms < 3000, JSON.stringify(plain));
		await dated;
		// (Without Watch the page waits for the lengths, but no longer than its 12 s.)
		const alone = await ask({ preview: '1' });
		check('a page left alone has its answer too', alone.files > 0 && alone.ms < 14_000, JSON.stringify(alone));
	}
});
console.log(bad ? `${bad} failed` : 'Watch overtakes the page: as it should');
process.exit(bad ? 1 : 0);
