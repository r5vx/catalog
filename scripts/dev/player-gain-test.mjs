import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(
	readFileSync(new URL('../../src/lib/playerGain.ts', import.meta.url), 'utf8')
)).toString('base64');

async function measure(moduleUrl, speech) {
	const { createPlayerGain, protectAudioPeak } = await import(moduleUrl);
	const rate = 48000;
	const measureSamples = (samples) => {
		let sum = 0;
		let peak = 0;
		for (const sample of samples) {
			sum += sample * sample;
			peak = Math.max(peak, Math.abs(sample));
		}
		return { rms: 20 * Math.log10(Math.sqrt(sum / samples.length)), peak };
	};
	const raw = Float32Array.from(speech);
	// Dialogue with raised phrases/transients, peaking at -0.2 dBFS.
	const hot = Float32Array.from(raw, (value, i) => {
		const t = i / rate;
		return value * (Math.sin(2 * Math.PI * t / 3) > 0.98 ? 3.5 : 1);
	});
	const peak = measureSamples(hot).peak;
	const samples = Float32Array.from(hot, (value) => value * 0.98 / peak);
	const rows = [];
	for (const volume of [0, 1, 2, 3, 4]) {
		const context = new OfflineAudioContext(1, samples.length, rate);
		const source = context.createBufferSource();
		source.buffer = context.createBuffer(1, samples.length, rate);
		source.buffer.copyToChannel(samples, 0);
		const gain = createPlayerGain(context, source, context.destination);
		gain.set(volume);
		source.start();
		const output = (await context.startRendering()).getChannelData(0);
		const before = measureSamples(Float32Array.from(samples, (value) => volume > 1 ? protectAudioPeak(value * volume) : value * volume));
		rows.push({ volume, before, after: measureSamples(output), untouched: output.every((sample, i) => sample === samples[i]) });
	}
	return rows;
}

if (!process.versions.electron) {
	const electron = (await import('electron')).default;
	const output = execFileSync(electron, [new URL(import.meta.url).pathname], { encoding: 'utf8', timeout: 45_000 });
	process.stdout.write(output);
} else {
	const { app, BrowserWindow } = await import('electron');
	app.disableHardwareAcceleration();
	void app.whenReady().then(async () => {
		const dialogue = [
			'I left the keys on the table. Did you see anybody come in?',
			'No. Wait a minute. Did you hear that outside?',
			'Come away from the window! We need to go. Now. The stairs are just around the corner.'
		].map((line, i) => execFileSync('ffmpeg', [
			'-v', 'error', '-f', 'lavfi', '-i', `flite=text='${line}':voice=${i === 1 ? 'slt' : 'kal'}`,
			'-ar', '48000', '-ac', '1', '-f', 'f32le', 'pipe:1'
		], { maxBuffer: 8 * 1024 * 1024 }));
		const pcm = Buffer.concat([dialogue[0], Buffer.alloc(48000 * 4), dialogue[1], Buffer.alloc(24000 * 4), dialogue[2]]);
		const win = new BrowserWindow({ show: false });
		await win.loadURL('about:blank');
		const rows = await win.webContents.executeJavaScript(
			`(${measure})(${JSON.stringify(moduleUrl)}, new Float32Array(Uint8Array.fromBase64('${pcm.toString('base64')}').buffer))`
		);
		assert.equal(rows[0].after.peak, 0);
		console.log('Player gain: synthesized dialogue with near-full-scale peaks; RMS dBFS before → after (peak dBFS before → after)');
		const db = (peak) => (20 * Math.log10(peak)).toFixed(2);
		for (const { volume, before, after } of rows.slice(1)) {
			console.log(`${volume * 100}%: ${before.rms.toFixed(2)} → ${after.rms.toFixed(2)} (${db(before.peak)} → ${db(after.peak)})`);
		}
		assert.ok(rows[1].untouched, 'Unity must be sample-identical');
		assert.ok(rows[1].before.peak >= 0.95, 'Fixture needs near-full-scale peaks');
		for (let i = 2; i < rows.length; i++) {
			assert.ok(rows[i].after.rms > rows[i - 1].after.rms + 1, 'Boost steps must audibly increase');
			assert.ok(rows[i].after.peak <= 1, 'Peak ceiling');
		}
		assert.ok(rows[4].after.rms > rows[4].before.rms + 2, '400% must beat the previous peak-only curve');
		app.exit(0);
	}).catch((error) => {
		console.error(error);
		app.exit(1);
	});
}
