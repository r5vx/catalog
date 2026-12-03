export class ResolveTiming {
	private readonly start = performance.now();
	private readonly steps: { name: string; start: number; end: number }[] = [];

	begin(name: string) {
		const start = performance.now();
		return () => this.steps.push({ name, start, end: performance.now() });
	}

	header() {
		return [
			`resolve;dur=${(performance.now() - this.start).toFixed(1)}`,
			...this.steps.sort((a, b) => a.start - b.start).map(({ name, start, end }) =>
				`${name};dur=${(end - start).toFixed(1)};desc="start +${(start - this.start).toFixed(1)} ms"`)
		].join(', ');
	}
}

export function timed<T>(timing: ResolveTiming | undefined, name: string, work: () => Promise<T>): Promise<T> {
	if (!timing) return work();
	const done = timing.begin(name);
	return Promise.resolve().then(work).finally(done);
}
