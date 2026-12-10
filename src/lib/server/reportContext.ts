import { AsyncLocalStorage } from 'node:async_hooks';

export function reportMedia(url: URL) {
	const params = url.searchParams;
	const number = (name: string, fallback: string) => {
		const value = params.get(name) ?? params.get(fallback);
		return value && /^\d{1,5}$/.test(value) ? Number(value) : undefined;
	};
	const title = params.get('title')?.trim().slice(0, 160) || undefined;
	const year = params.get('year')?.trim();
	return {
		title,
		year: year && /^\d{4}$/.test(year) ? year : undefined,
		season: number('season', 'resume_s'),
		episode: number('episode', 'resume_e')
	};
}

type Context = ReturnType<typeof reportMedia> & { screen: string; page: string };
export const reportContext = new AsyncLocalStorage<Context>();
