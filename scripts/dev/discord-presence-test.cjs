const assert = require('node:assert/strict');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: wait } = require('node:timers/promises');
const { Client } = require('@xhayper/discord-rpc');
const { activityFor, createPresence } = require('../../electron/discordPresence.cjs');

async function main() {
	const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-discord-'));
	const socketPath = process.platform === 'win32' ? `\\\\?\\pipe\\catalog-discord-test-${process.pid}` : path.join(temp, 'discord-ipc-0');
	const sockets = new Set();
	const commands = [];
	const handshake = [];
	const server = net.createServer((socket) => {
		sockets.add(socket);
		socket.on('error', () => {});
		socket.on('close', () => sockets.delete(socket));
		let buffer = Buffer.alloc(0);
		socket.on('data', (chunk) => {
			buffer = Buffer.concat([buffer, chunk]);
			while (buffer.length >= 8 && buffer.length >= 8 + buffer.readUInt32LE(4)) {
				const op = buffer.readUInt32LE(0), size = buffer.readUInt32LE(4);
				const message = JSON.parse(buffer.subarray(8, 8 + size));
				buffer = buffer.subarray(8 + size);
				let reply;
				if (op === 0) {
					handshake.push(message);
					reply = { cmd: 'DISPATCH', evt: 'READY', data: { user: { id: '1', username: 'Test' } } };
				} else if (op === 1 && message.cmd === 'SET_ACTIVITY') {
					commands.push({ at: Date.now(), activity: message.args.activity ?? null });
					reply = { cmd: message.cmd, nonce: message.nonce, data: message.args.activity ?? null };
				}
				if (!reply) continue;
				const body = Buffer.from(JSON.stringify(reply)), header = Buffer.alloc(8);
				header.writeUInt32LE(1, 0);
				header.writeUInt32LE(body.length, 4);
				socket.write(Buffer.concat([header, body]));
			}
		});
	});
	const eventually = async (condition) => {
		for (let i = 0; i < 250; i++) { if (condition()) return; await wait(20); }
		assert.fail(`Discord command not received: ${JSON.stringify(commands)}`);
	};
	const interval = 150;
	const clientId = '123456789';
	const presence = createPresence({ clientId, interval, makeClient: (id) => new Client({
		clientId: id,
		transport: { type: 'ipc', pathList: [{ platform: [process.platform], format: () => socketPath }] }
	}) });
	const start = Date.now() - 50000, end = start + 3600000;
	const film = { kind: 'video', title: 'Example', episode: 'S1 E3 · Third episode', poster: 'https://image.tmdb.org/t/p/w500/art.jpg', start, end };
	try {
		assert.equal(activityFor({ kind: 'live', title: 'News' }).state, 'Live TV');
		assert.equal(activityFor({ kind: 'video', title: 'Film', poster: 'https://elsewhere.test/p.jpg' }).largeImageKey, 'catalog');
		assert.equal(activityFor({ ...film, paused: true }).startTimestamp, undefined);
		const off = createPresence({ clientId: '', makeClient: () => assert.fail('Unconfigured presence connected') });
		off.update(film);
		await off.stop();
		presence.update(film);
		await wait(interval * 2);
		await new Promise((resolve, reject) => server.once('error', reject).listen(socketPath, resolve));
		presence.update(film);
		await eventually(() => commands.length === 1);
		assert.deepEqual(handshake[0], { v: 1, client_id: clientId });
		assert.equal(commands[0].activity.details, 'Watching Example');
		assert.equal(commands[0].activity.state, 'S1 E3 · Third episode');
		assert.equal(commands[0].activity.assets.large_image, film.poster);
		assert.equal(commands[0].activity.assets.small_image, 'catalog');
		assert.deepEqual(commands[0].activity.timestamps, { start, end });
		presence.update({ ...film, paused: true });
		presence.update({ kind: 'game', title: 'Freeze Frame' });
		await eventually(() => commands.length === 2);
		assert.ok(commands[1].at - commands[0].at >= interval - 5);
		assert.equal(commands[1].activity.details, 'Playing Freeze Frame');
		presence.update({ ...film, hideTitle: true });
		await eventually(() => commands.length === 4);
		assert.equal(commands[2].activity, null);
		assert.equal(commands[3].activity.details, 'Watching something');
		assert.equal(commands[3].activity.assets.large_image, 'catalog');
		assert.equal(commands[3].activity.state, undefined);
		assert.equal(commands[3].activity.timestamps, undefined);
		for (const socket of sockets) socket.destroy();
		await eventually(() => handshake.length === 2 && commands.length === 5);
		assert.equal(commands[4].activity.details, 'Watching something');
		presence.update(null);
		await eventually(() => commands.length === 6);
		assert.equal(commands[5].activity, null);
		presence.update({ ...film, paused: true });
		await eventually(() => commands.length === 7);
		assert.equal(commands[6].activity.state, 'Paused · S1 E3 · Third episode');
		assert.equal(commands[6].activity.timestamps, undefined);
		await presence.stop();
		assert.equal(commands[7].activity, null);
		console.log('PASS Discord mock IPC: opt-in, late startup, reconnect, throttling, pause, privacy, artwork, timestamps, idle and quit clearing');
	} finally {
		await presence.stop();
		for (const socket of sockets) socket.destroy();
		if (server.listening) await new Promise((resolve) => server.close(resolve));
		fs.rmSync(temp, { recursive: true, force: true });
	}
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
