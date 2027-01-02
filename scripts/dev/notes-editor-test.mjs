/**
 * Writes in the notes editor the way a person does (real key presses in a hidden Edge) and checks what's on the page
 * and what was saved.
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/notes-editor-test.mjs <a library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const library = join(work, 'notes', 'library.db');
mkdirSync(join(work, 'notes'), { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
copyFileSync(from, library);
const sql = (text, ...values) => {
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec('PRAGMA busy_timeout = 5000');
	try {
		return db.prepare(text)[/^select/i.test(text) ? 'get' : 'run'](...values);
	} finally {
		db.close();
	}
};
sql("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'nyaa', 'tailscaleWithCatalog', 'pin', 'pinHash')");

let passed = 0;
let failed = 0;
const check = (name, ok, more = '') => {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || more === '' ? '' : ` · ${more}`}`);
};

await offlineRun({
	library,
	work,
	test: async (page, base) => {
		const api = (method, body) => fetch(`${base}/api/notes`, { method, headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) }).then((r) => r.json());
		const { id } = await api('PUT', {});
		const saved = () => sql('SELECT body FROM notes WHERE id = ?', id).body;
		const open = async (body = '') => {
			// (The page saves what it has as it closes, so that comes first.)
			await page.nav('about:blank');
			await wait(400);
			await api('POST', { id, title: 'Editor test', body });
			await page.nav(`${base}/notes/${id}`);
			// Its editor is on the page before it listens: it's ready once it answers something dragged over it.
			for (let i = 0; i < 100 && !(await page.eval("document.querySelector('[contenteditable=true]')?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true })) === false").catch(() => false)); i++) await wait(150);
			await wait(700);
			await page.eval("window.ed = document.querySelector('[contenteditable=true]'); ed.focus(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r)");
		};
		const html = () => page.eval('ed.innerHTML.replace(/<!--.*?-->/g, "").trim()');
		const type = (text) => page.type(text);
		const button = (name) => page.eval(`(() => { const b = [...document.querySelectorAll('.menu button'), ...document.querySelectorAll('.toolbar button')].find((x) => (x.title || x.textContent).trim().startsWith(${JSON.stringify(name)})); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); b.click(); })()`);
		const paste = (text, rich = '') =>
			page.eval(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); ${rich ? `d.setData('text/html', ${JSON.stringify(rich)});` : ''} ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
		const selectWord = (word) =>
			page.eval(`(() => { const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const i = w.currentNode.data.indexOf(${JSON.stringify(word)}); if (i >= 0) { const r = document.createRange(); r.setStart(w.currentNode, i); r.setEnd(w.currentNode, i + ${word.length}); getSelection().removeAllRanges(); getSelection().addRange(r); return true; } } return false; })()`);

		// ---- links
		await open();
		await paste('https://example.com/a_(b)?x=1');
		check('a pasted address is a link', /<a href="https:\/\/example\.com\/a_\(b\)\?x=1">/.test(await html()), await html());
		const blue = await page.eval("getComputedStyle(ed.querySelector('a')).color");
		const plain = await page.eval('getComputedStyle(ed).color');
		check('and it is blue', blue !== plain && /^(?:rgb|color)/.test(blue), `${blue} / ${plain}`);
		await type(' and more');
		check('typing after it stays outside', (await page.eval("ed.querySelector('a').textContent")) === 'https://example.com/a_(b)?x=1', await html());
		await wait(1600);
		check('it is saved', saved().includes('<a href="https://example.com/a_(b)?x=1">'), saved());

		await open();
		await type('See www.example.org/x. Then mail me@example.com now');
		check('typed addresses become links, without the full stop', /<a href="https:\/\/www\.example\.org\/x">www\.example\.org\/x<\/a>\./.test(await html()) && /<a href="mailto:me@example\.com">/.test(await html()), await html());
		await open();
		await type('https://example.com');
		await page.key('Enter');
		await type('next');
		check('Enter makes one too', /<a href="https:\/\/example\.com">https:\/\/example\.com<\/a>/.test(await html()) && !/<a[^>]*>[^<]*next/.test(await html()), await html());
		await open('<p>old page https://example.com/old here</p>');
		check('a page written before has its links', /<a href="https:\/\/example\.com\/old">/.test(await html()), await html());
		await open('<p>read this page</p>');
		await selectWord('this');
		await paste('https://example.com/p');
		check('an address pasted over a word links the word', /<a href="https:\/\/example\.com\/p">this<\/a>/.test(await html()), await html());
		await page.eval("ed.querySelector('a').click()");
		await wait(150);
		check('a click on a link shows where it goes', (await page.eval("document.querySelector('.link-card a')?.textContent")) === 'example.com/p');
		await page.eval("document.querySelector('.link-card button[title=\"Remove link\"]').click()");
		await wait(1500);
		check('a link taken off', !/<a /.test(saved()) && /class="nolink"/.test(saved()), saved());
		await open('<p>S1.E2 v1.2.3 and 12.5 a.b file.txt No.1</p>');
		check('ordinary dots are not links', !/<a /.test(await html()), await html());

		// ---- as you type
		await open();
		await type('# Title');
		check('# makes a heading', /<h2>Title<\/h2>/.test(await html()), await html());
		await page.key('Enter');
		await type('some **bold** and ~~gone~~ and `code` end');
		const marked = await html();
		check('**bold**, ~~struck~~, `code`', /<b>bold<\/b>/.test(marked) && /<s>gone<\/s>/.test(marked) && /<code>code<\/code>/.test(marked) && !/<code>[^<]*end/.test(marked) && !/<b>[^<]*and/.test(marked), marked);
		await wait(1500);
		check('the invisible mark is not saved', !saved().includes('​') && /<code>code<\/code>/.test(saved()), saved());
		await open();
		await type('a -> b -- c... (c) d');
		check('arrows, dashes and dots', /a → b — c… © d/.test((await page.eval('ed.innerText')).replace(/ /g, ' ')), await page.eval('ed.innerText'));
		await open();
		await type('wait... ');
		await page.keys('z', ['ctrl']);
		check('Ctrl+Z takes back only the change', (await page.eval('ed.innerText')).replace(/ /g, ' ').startsWith('wait... '), await page.eval('ed.innerText'));
		await type('x');
		check('and the caret stays where it was', /wait\.\.\. ?x/.test((await page.eval('ed.innerText')).replace(/ /g, ' ')), await page.eval('ed.innerText'));
		await open();
		await type('above');
		await page.key('Enter');
		await type('---');
		await page.key('Enter');
		await type('below');
		check('--- makes a divider', /above.*<hr>.*below/s.test(await html()) && !(await html()).includes('---'), await html());

		// ---- lists
		await open();
		await type('[] milk');
		await page.key('Enter');
		await type('eggs');
		check('[] makes a checklist', /<ul class="checks"><li>milk<\/li><li>eggs<\/li><\/ul>/.test(await html()), await html());
		const box = await page.eval("(() => { const b = ed.querySelector('li').getBoundingClientRect(); return [b.left + 9, b.top + 13]; })()");
		await page.click(...box);
		await wait(1500);
		check('a click ticks it, and that is saved', /<ul class="checks"><li class="done">milk<\/li><li>eggs<\/li><\/ul>/.test(saved()), saved());
		await open();
		await type('3. three');
		await page.key('Enter');
		await type('four');
		await wait(1500);
		check('a list that starts at 3 still does after saving', /<ol start="3"><li>three<\/li><li>four<\/li><\/ol>/.test(saved()), saved());

		// ---- looks
		await open('<p>one two three</p>');
		await selectWord('two');
		await button('Text color');
		await wait(100);
		await button('Red');
		await selectWord('three');
		await button('Highlight');
		await wait(100);
		await button('Yellow');
		await button('Center');
		await wait(1500);
		check('color, highlight and centered are saved', /color: rgb\(224, 62, 62\)/.test(saved()) && /background-color: rgb\(255, 221, 87\)/.test(saved()) && /text-align: center/.test(saved()), saved());
		await selectWord('two');
		await button('Text color');
		await wait(100);
		await button('No color');
		await wait(1500);
		check('and a color comes off', !/224, 62, 62|1, 2, 3/.test(saved()) && saved().includes('two'), saved());
		await selectWord('one');
		await button('Bold');
		check('the toolbar shows bold is on', await page.eval("document.querySelector('.toolbar button[title^=Bold]').classList.contains('on')"));
		await button('Text style');
		await wait(100);
		await button('Heading 2');
		await wait(1500);
		check('text style from the menu', /<h3[^>]*>/.test(saved()), saved());

		// ---- tables
		await open('<p>before</p>');
		await button('Table');
		await wait(100);
		await page.eval("document.querySelector('.grid button[aria-label=\"2 × 2\"]').click()");
		await type('a');
		await page.key('Tab');
		await type('b');
		await page.key('Tab');
		await type('c');
		await page.key('Tab');
		await type('d');
		await page.key('Tab');
		await type('e');
		await wait(1500);
		const cells = [...saved().matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1].replace(/<br \/>/g, ''));
		check('a table, Tab from cell to cell, and a new row at the end', cells.join('|') === 'a|b|c|d|e|', cells.join('|'));
		await button('Table');
		await wait(100);
		await button('Delete row');
		await wait(1500);
		check('a row deleted', (saved().match(/<tr>/g) ?? []).length === 2, saved());

		// ---- pasting from elsewhere
		await open();
		await paste('Big\nbold text\none\ntwo', '<meta charset="utf-8"><style>p{color:red}</style><b style="font-weight:normal"><h1 style="color:#000">Big</h1><p style="color:#000;background:#fff"><span style="font-weight:700">bold</span> text <a href="https://example.com/z" onclick="x()">z</a></p><ul><li><p>one</p></li><li><p>two</p></li></ul><script>alert(1)</script></b>');
		await wait(1500);
		const pasted = saved();
		check('a paste keeps headings, bold, links and lists', /<h2[^>]*>Big<\/h2>/.test(pasted) && /<b>bold<\/b>/.test(pasted) && /<a href="https:\/\/example\.com\/z">z<\/a>/.test(pasted) && /<li>one<\/li><li>two<\/li>/.test(pasted), pasted);
		check('and no scripts or foreign colors', !/script|onclick|#000|rgb\(0|#fff/.test(pasted), pasted);
		await page.keys('z', ['ctrl']);
		check('Ctrl+Z takes back the whole paste', !(await page.eval('ed.innerText')).includes('Big'), await html());

		// ---- find and replace, words
		await open('<p>cat and cat and dog</p>');
		await page.keys('f', ['ctrl']);
		await wait(200);
		await page.eval(`(() => { const [a, b] = document.querySelectorAll('.find input'); const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; set(a, 'cat'); set(b, 'bird'); })()`);
		await wait(200);
		await page.eval("[...document.querySelectorAll('.find .words')].at(-1).click()");
		await wait(1600);
		check('Replace all', saved().includes('bird and bird and dog'), saved());
		check('the word count', (await page.eval("document.querySelector('.count:not(.tabular)').textContent")).trim() === '5 words', await page.eval("document.querySelector('.hint').textContent"));

		// ---- a picture's size
		await open('<p>x</p><img src="/media/none.png" alt="" style="width: 240px; max-width: 100%; position: fixed">');
		check('a picture keeps the width it was dragged to, and nothing else', /<img src="\/media\/none\.png" alt="" style="width: 240px" \/>/.test(saved()), saved());

		// ---- typing above a picture on the next line: no scroll anchor jumps, room under the toolbar
		const noteRoom = await page.eval(`(() => {
			const wrap = document.querySelector('.wrap');
			return {
				anchor: wrap && getComputedStyle(wrap).overflowAnchor,
				classed: document.documentElement.classList.contains('note-editing'),
				padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0,
				sticky: getComputedStyle(document.querySelector('.toolbar')).position
			};
		})()`);
		check('typing above a picture keeps the caret clear of the sticky toolbar', noteRoom.anchor === 'none' && noteRoom.classed && noteRoom.padding >= 50 && noteRoom.sticky === 'sticky', JSON.stringify(noteRoom));

		// Actually type until the line wraps with a picture below: scroll anchoring used to move the
		// picture back and drag the words being typed up under the sticky toolbar.
		await page.size(900, 520);
		await open('<p>Start here</p><p><img src="/media/none.png" alt="" width="420" height="900"></p><p>Bottom</p>');
		await page.eval("scrollTo(0, 0); ed.focus(); (() => { const p = ed.querySelector('p'); const r = document.createRange(); r.setStart(p.firstChild, p.firstChild.length); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()");
		const beforeWrap = await page.eval("({ scrollY: Math.round(scrollY), caretTop: Math.round(getSelection().getRangeAt(0).getBoundingClientRect().top), barBottom: Math.round(document.querySelector('.toolbar').getBoundingClientRect().bottom) })");
		await type(' ' + 'more words '.repeat(14));
		const afterWrap = await page.eval(`(() => {
			const rect = getSelection().getRangeAt(0).getBoundingClientRect();
			const bar = document.querySelector('.toolbar').getBoundingClientRect();
			return { scrollY: Math.round(scrollY), caretTop: Math.round(rect.top), caretBottom: Math.round(rect.bottom), toolbarBottom: Math.round(bar.bottom), viewport: innerHeight, wrapped: ed.querySelector('p').getBoundingClientRect().height > 30 };
		})()`);
		check('typing a line above a picture wraps without scrolling the line under the toolbar', afterWrap.wrapped && afterWrap.scrollY === beforeWrap.scrollY && afterWrap.caretTop >= afterWrap.toolbarBottom - 1 && afterWrap.caretBottom <= afterWrap.viewport + 1, JSON.stringify({ beforeWrap, afterWrap }));

		// ---- how it looks
		const sample = '<h2>Weekend plan</h2><p>Book the cabin at https://example.com/cabin and <span style="color: rgb(224, 62, 62)">pay by Friday</span>. <span style="background-color: rgb(255, 221, 87)">Bring the projector</span>, <b>two blankets</b> and <code>hdmi</code>.</p><ul class="checks"><li class="done">Snacks</li><li>Download the films</li><li>Charge the speaker</li></ul><table><tbody><tr><td><b>Night</b></td><td><b>Film</b></td></tr><tr><td>Friday</td><td>Heat</td></tr></tbody></table><blockquote>Checkout is at eleven</blockquote>';
		for (const theme of ['dark', 'light', 'sepia']) {
			await open(sample);
			await page.eval(`document.documentElement.dataset.theme = '${theme}'`);
			await page.size(1400, 1000);
			await page.eval("document.querySelector('.note-body a').click()");
			await wait(400);
			await page.shot(join(work, `notes-${theme}.png`));
		}
		await page.size(390, 844, true);
		await open(sample);
		await wait(300);
		check('no sideways scroll on a phone', await page.eval('document.documentElement.scrollWidth <= innerWidth + 1'));
		await page.shot(join(work, 'notes-phone.png'));
		check('no script errors', page.problems.length === 0, page.problems.join(' | ').slice(0, 600));
	}
});
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
