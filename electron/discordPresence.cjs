const DISCORD_CLIENT_ID = '1578803939065987134';
const UPDATE_MS = 15_000;

async function withDeadline(request, ms = 5000) {
	let timer;
	try {
		return await Promise.race([request, new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error('Discord IPC timeout')), ms);
			timer.unref();
		})]);
	} finally {
		clearTimeout(timer);
	}
}

function activityFor(input) {
	if (!input || !['video', 'live', 'game'].includes(input.kind)) return null;
	const text = (value) => typeof value === 'string' ? [...value.trim()].slice(0, 120).join('') : '';
	const hidden = input.hideTitle === true;
	const title = hidden ? '' : text(input.title);
	const episode = hidden ? '' : text(input.episode);
	const details = title ? `${input.kind === 'game' ? 'Playing' : 'Watching'} ${title}`
		: input.kind === 'game' ? 'Playing a game' : 'Watching something';
	const playing = input.paused !== true;
	const poster = !hidden && typeof input.poster === 'string' && /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\/[\w.-]+$/u.test(input.poster) ? input.poster : null;
	const state = [!playing && 'Paused', episode || (!hidden && input.kind === 'live' && 'Live TV')].filter(Boolean).join(' · ');
	return {
		type: input.kind === 'game' ? 0 : 3,
		details: text(details), state: text(state) || undefined,
		smallImageKey: 'catalog', smallImageText: 'Catalog',
		largeImageKey: poster ?? 'catalog',
		...(!hidden && playing && Number.isFinite(input.start) && input.start > 0
			? { startTimestamp: input.start, ...(Number.isFinite(input.end) && input.end > Date.now() ? { endTimestamp: input.end } : {}) } : {})
	};
}

function createPresence({ clientId = DISCORD_CLIENT_ID, interval = UPDATE_MS,
	makeClient = (id) => new (require('@xhayper/discord-rpc').Client)({ clientId: id })
} = {}) {
	let wanted = null, sent = null, client = null, ready = false, busy = false;
	let timer, next = 0, stopped = false, clearFirst = false, hidden = false;
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

	function later(delay) {
		clearTimeout(timer);
		timer = setTimeout(() => void flush(), delay);
		timer.unref();
	}

	async function flush() {
		clearTimeout(timer);
		if (!clientId || stopped || busy) return;
		if (!clearFirst && same(wanted, sent)) return;
		if (wanted && !clearFirst && Date.now() < next) return later(next - Date.now());
		busy = true;
		try {
			if (!ready && wanted) {
				const pending = makeClient(clientId);
				client = pending;
				const disconnected = () => {
					if (client !== pending) return;
					client = null;
					ready = false;
					sent = null;
					next = Date.now() + interval;
					if (wanted && !stopped) later(interval);
				};
				pending.on('disconnected', disconnected);
				await withDeadline(pending.login());
				if (stopped || client !== pending) return;
				// This transport skips its close event when Discord abruptly closes the socket.
				const transport = pending.transport;
				transport?.socket?.once('close', () => {
					clearInterval(transport.heartbeatTimer);
					clearTimeout(transport.timeoutTimer);
					disconnected();
				});
				ready = true;
			}
			if (ready && client) {
				const active = client;
				const target = clearFirst ? null : wanted;
				clearFirst = false;
				if (target) {
					next = Date.now() + interval;
					await withDeadline(active.user.setActivity(target));
				} else {
					await withDeadline(active.user.clearActivity());
				}
				if (active === client) sent = target;
			} else {
				clearFirst = false;
			}
		} catch {
			const failed = client;
			client = null;
			ready = false;
			sent = null;
			clearFirst = false;
			next = Date.now() + interval;
			await failed?.destroy().catch(() => {});
		} finally {
			busy = false;
			if (!stopped && (clearFirst || !same(wanted, sent))) later(clearFirst || !wanted ? 0 : Math.max(0, next - Date.now()));
		}
	}

	return {
		update(input) {
			if (stopped || !clientId) return;
			const activity = activityFor(input);
			const hide = input?.hideTitle === true;
			if (wanted && (!activity || hide && !hidden)) clearFirst = true;
			hidden = hide;
			if (same(wanted, activity) && !clearFirst) return;
			wanted = activity;
			void flush();
		},
		async stop() {
			stopped = true;
			clearTimeout(timer);
			const active = client;
			client = null;
			if (!active) return;
			try {
				await withDeadline(active.user?.clearActivity(), 300);
			} catch {
			} finally {
				await withDeadline(active.destroy(), 300).catch(() => {});
			}
		}
	};
}

module.exports = { DISCORD_CLIENT_ID, createPresence, activityFor };
