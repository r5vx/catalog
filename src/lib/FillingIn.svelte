<script lang="ts" module>
	/**
	 * Whether the filling in has already finished (or had nothing to do) since Catalog started.
	 *
	 * Outside the component, so going back to the library doesn't start the watching again: the
	 * job itself only runs once, a few seconds after the app opens.
	 */
	let nothingLeft = false;
</script>

<script lang="ts">
	/**
	 * A quiet line while runtimes and scores are being fetched.
	 *
	 * It runs by itself after the app opens, which is right — but invisible
	 * work looks like nothing happening, and "Longest" being empty for the
	 * first minute looks like a bug. So it says so, on the page you're already
	 * looking at, and disappears when it's done.
	 */
	type State = {
		status: 'idle' | 'working' | 'done' | 'failed';
		done: number;
		total: number;
		label: string;
	};

	let fill = $state<State>({ status: 'idle', done: 0, total: 0, label: '' });
	let finishedJustNow = $state(false);

	const percent = $derived(fill.total > 0 ? Math.round((fill.done / fill.total) * 100) : 0);

	async function read() {
		try {
			const response = await fetch('/api/backfill');
			if (!response.ok) return;

			const was = fill.status;
			const answer = await response.json();
			fill = answer.state;
			// Nothing in the library is missing a runtime or a score, so the job has nothing to do
			// and this has nothing to show: it can stop looking rather than ask fifteen times.
			if (answer.missing === 0 && fill.status !== 'working') nothingLeft = true;

			// Worth a moment of "done" rather than vanishing mid-sentence.
			if (was === 'working' && fill.status === 'done') {
				finishedJustNow = true;
				setTimeout(() => (finishedJustNow = false), 6000);
			}
		} catch {
			// Nothing said: `fill` is left as it was, and the loop below asks again.
		}
	}

	$effect(() => {
		// Nothing left to fill in, so there is nothing to watch for: every later visit to the
		// library asked three more times for an answer that cannot change again until Catalog is
		// started afresh (2026-12-19). The job runs once, shortly after the app opens.
		if (nothingLeft) return;

		let stop = false;

		(async () => {
			// It starts a few seconds after the app does, so keep looking while it hasn't begun
			// ('idle'). Once it says anything else there's nothing left to wait for: asking on
			// through the full 30 s was fifteen more questions with the same answer (2026-12-19).
			const until = Date.now() + 30_000;

			while (!stop && !nothingLeft && Date.now() < until) {
				await read();
				if (fill.status !== 'idle') break;
				await new Promise((resolve) => setTimeout(resolve, 2000));
			}

			while (!stop && fill.status === 'working') {
				await new Promise((resolve) => setTimeout(resolve, 1200));
				await read();
			}

			// Finished, or never had anything to do: don't ask again until Catalog starts afresh.
			if (!stop && fill.status !== 'working') nothingLeft = true;
		})();

		return () => {
			stop = true;
		};
	});
</script>

{#if fill.status === 'working'}
	<div class="filling" role="status" aria-live="polite">
		<div class="bar"><div class="fill" style="width: {Math.max(3, percent)}%"></div></div>
		<p>
			<span class="faint">Filling in runtimes and scores</span>
			<span class="faint tabular">{fill.done} of {fill.total}</span>
		</p>
	</div>
{:else if finishedJustNow}
	<p class="done faint" role="status">Runtimes and scores are up to date.</p>
{/if}

<style>
	.filling {
		display: flex;
		flex-direction: column;
		gap: 5px;
		margin-bottom: 16px;
	}

	.bar {
		width: 100%;
		height: 3px;
		background: var(--sunk);
		border-radius: 100px;
		overflow: hidden;
	}

	.fill {
		height: 100%;
		background: var(--accent);
		border-radius: 100px;
		transition: width 0.6s ease;
	}

	.filling p {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin: 0;
		font-size: var(--text-xs);
	}

	.done {
		font-size: var(--text-xs);
		margin: 0 0 16px;
	}
</style>
