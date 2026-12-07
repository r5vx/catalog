/**
 * Client-side cache for Settings pages so opening Settings or switching between
 * Settings tabs renders immediately with zero "Loading…" / "Looking…" pop-in.
 * Preloaded in the background shortly after Catalog starts and refreshed quietly
 * whenever a settings page mounts.
 */
export const settingsCache: {
	onlineStatus: unknown;
	onlinePrivacy: { hideProfile: boolean; hideFriends: boolean } | null;
	ownerReports: { reports: unknown[]; lookedAt: number } | null;
	inventoryStatus: unknown;
	inventoryReport: { day: string; data: unknown } | null;
	serverUse: { days: unknown[]; features: Record<string, Record<string, number>>; installations: unknown; limits: unknown } | null;
	watchProgress: unknown[] | null;
	updateInfo: unknown;
} = {
	onlineStatus: null,
	onlinePrivacy: null,
	ownerReports: null,
	inventoryStatus: null,
	inventoryReport: null,
	serverUse: null,
	watchProgress: null,
	updateInfo: null
};

let preloading: Promise<void> | null = null;
const today = () => new Date().toLocaleDateString('en-CA');

export function preloadSettings(isOwner = false): Promise<void> {
	if (preloading) return preloading;
	const preloadOwner = () => {
		const day = today();
		return Promise.all([
			fetch('/api/online/reports')
				.then((r) => (r.ok ? r.json() : null))
				.then((data) => {
					if (data?.reports) settingsCache.ownerReports = { reports: data.reports, lookedAt: Date.now() };
				})
				.catch(() => {}),
			fetch('/api/owner/inventory?view=status')
				.then((r) => (r.ok ? r.json() : null))
				.then((data) => {
					if (data) settingsCache.inventoryStatus = data;
				})
				.catch(() => {}),
			fetch(`/api/owner/inventory?view=report&day=${day}`)
				.then((r) => (r.ok ? r.json() : null))
				.then((data) => {
					if (data) settingsCache.inventoryReport = { day, data };
				})
				.catch(() => {}),
			fetch('/api/online/usage')
				.then((r) => (r.ok ? r.json() : null))
				.then((data) => {
					if (data?.days) {
						settingsCache.serverUse = {
							days: data.days,
							features: data.features ?? {},
							installations: data.installations ?? null,
							limits: data.limits ?? null
						};
					}
				})
				.catch(() => {})
		]);
	};

	const tasks: Promise<unknown>[] = [
		fetch('/api/online')
			.then((r) => (r.ok ? r.json() : null))
			.then(async (status) => {
				if (!status) return;
				settingsCache.onlineStatus = status;
				const follow: Promise<unknown>[] = [];
				if (status.connected && status.account?.id) {
					follow.push(
						fetch(`/api/online/c/people/${status.account.id}/profile`)
							.then((r) => (r.ok ? r.json() : null))
							.then((mine) => {
								if (mine) settingsCache.onlinePrivacy = mine.privacy ?? { hideProfile: false, hideFriends: false };
							})
							.catch(() => {})
					);
				}
				if (status.owner && !isOwner) follow.push(preloadOwner());
				await Promise.all(follow);
			})
			.catch(() => {}),
		fetch('/api/watch/progress?all=1')
			.then((r) => (r.ok ? r.json() : null))
			.then((data) => {
				if (Array.isArray(data)) settingsCache.watchProgress = data;
			})
			.catch(() => {}),
		fetch('/api/update')
			.then((r) => (r.ok ? r.json() : null))
			.then((data) => {
				if (data) settingsCache.updateInfo = data;
			})
			.catch(() => {})
	];

	if (isOwner) tasks.push(preloadOwner());

	preloading = Promise.all(tasks)
		.then(() => undefined)
		.finally(() => { preloading = null; });
	return preloading;
}
