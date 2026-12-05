export function gameLookup<T>(load: (query: string, signal: AbortSignal) => Promise<T>, publish: (value: T | null) => void, delay: number) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let active: AbortController | undefined;
	function cancel() {
		clearTimeout(timer);
		active?.abort();
		active = undefined;
	}
	return {
		cancel,
		search(text: string) {
			cancel();
			const query = text.trim();
			if (query.length < 2) return;
			const request = new AbortController();
			active = request;
			timer = setTimeout(async () => {
				try {
					const value = await load(query, request.signal);
					if (!request.signal.aborted) publish(value);
				} catch {
					if (!request.signal.aborted) publish(null);
				}
			}, delay);
		}
	};
}
