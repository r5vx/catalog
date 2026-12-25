// A sharper copy taking over from the one that's playing, without a stop. Hidden, with two copies of the same video:
//   npx electron -r scripts/dev/hide-windows.cjs --user-data-dir=<scratch> scripts/dev/quality-promotion-test.cjs <low.mp4> <high.mp4>
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const ts = require('typescript');

app.whenReady().then(async () => {
	const win = new BrowserWindow({ webPreferences: { webSecurity: false, backgroundThrottling: false } });
	await win.loadURL('data:text/html,<video muted></video><video muted style="opacity:0"></video>');
	const code = ts.transpileModule(readFileSync(resolve(__dirname, '../../src/lib/qualityPromotion.ts'), 'utf8'),
		{ compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
	const moduleUrl = 'data:text/javascript,' + encodeURIComponent(code);
	const [low, high] = process.argv.slice(-2).map(file => /^https?:\/\//.test(file) ? file : pathToFileURL(resolve(file)).href);
	const result = await win.webContents.executeJavaScript(`(async () => {
		const { bufferedThrough, promoteBufferedVideo } = await import(${JSON.stringify(moduleUrl)});
		const [low, high] = document.querySelectorAll('video');
		const load = (video, src) => new Promise((resolve, reject) => {
			video.oncanplay = resolve;
			video.onerror = () => reject(Error('Video could not load: ' + src));
			video.src = src;
		});
		await Promise.all([load(low, ${JSON.stringify(low)}), load(high, ${JSON.stringify(high)})]);
		const widths = [low.videoWidth, high.videoWidth];
		const durations = [low.duration, high.duration];
		let waiting = 0;
		let standbyWaiting = 0;
		let delta = null;
		let active = low;
		await low.play();
		low.onwaiting = high.onwaiting = (event) => {
			if (event.currentTarget === active) waiting++;
			else standbyWaiting++;
		};
		const rejectMismatch = await promoteBufferedVideo(low, high, () => false, () => true, () => {});
		const promoted = await promoteBufferedVideo(low, high, () => true, () => true, () => {
			delta = high.currentTime - low.currentTime;
			low.style.opacity = '0';
			high.style.opacity = '1';
			active = high;
			low.pause();
		});
		const ahead = bufferedThrough(high, low.currentTime);
		const start = active.currentTime;
		const startWall = performance.now();
		await new Promise(resolve => setTimeout(resolve, 1000));
		return { promoted, rejectMismatch, widths, durations, ahead, waiting, standbyWaiting, delta, advanced: active.currentTime - start, elapsed: (performance.now() - startWall) / 1000 };
	})()`);
	console.log(JSON.stringify(result));
	assert.equal(result.promoted, true);
	assert.equal(result.rejectMismatch, false);
	assert.ok(result.widths[1] > result.widths[0]);
	assert.equal(result.waiting, 0);
	assert.ok(Math.abs(result.delta) <= 0.25 && result.advanced >= result.elapsed - 0.15);
	app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
