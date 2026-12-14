import { keptMe } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * A page's line for news from the meeting point (src/lib/server/onlinePush.ts), kept open as
 * server-sent events: `live` (whether news comes the moment it happens), `msg` (a whisper for the
 * profile looking), `notice` (something a friend sent them), `room` (a room changed: its code) and `resync` (look once: the line was just
 * opened again). src/lib/chat.svelte.ts listens, and asks the meeting point at once.
 */
export const GET: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const { listenForNews, pushLive } = await import('$lib/server/onlinePush');
	const encoder = new TextEncoder();
	let stop = () => {};
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			const write = (text: string) => {
				try {
					controller.enqueue(encoder.encode(text));
				} catch {
					stop();
				}
			};
			const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
			send('live', { live: pushLive() });
			const unlisten = listenForNews((news) => {
				if (news.t === 'live') send('live', { live: news.live });
				else if (news.t === 'resync') send('resync', {});
				else if (news.t === 'room') send('room', { code: news.code });
				else if (news.t === 'msg' || news.t === 'notice') {
					// (Only for the person this page is: another profile's whisper isn't news here. Not known yet: told anyway.)
					const me = keptMe(profile);
					if (!me || me.id === news.to) send(news.t, news.t === 'msg' ? { id: news.id } : {});
				}
			});
			// (A line nothing goes down for a long while can be closed on the way, by a phone's browser say.)
			const beat = setInterval(() => write(': still here\n\n'), 25_000);
			stop = () => {
				unlisten();
				clearInterval(beat);
			};
			request.signal.addEventListener('abort', () => {
				stop();
				try {
					controller.close();
				} catch {}
			});
		},
		cancel() {
			stop();
		}
	});
	return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
};
