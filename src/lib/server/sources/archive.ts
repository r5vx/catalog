import type { FileOption } from '../showbox';

type Work = {
	id: string;
	file: string;
	title: string;
	aliases?: string[];
	year: number;
};

// Reviewed full films only; an Archive search hit does not establish upload rights or identity.
const works: Work[] = [
	{ id: 'PassageDeVenus1874', file: 'Passage de Venus, 1874.mp4', title: 'Passage of Venus', aliases: ['The Passage of Venus', 'Passage de Vénus'], year: 1874 },
	{ id: 'Roundhay_Garden_Scene', file: '1888roundhaygardenscene1888mpg1.mp4', title: 'Roundhay Garden Scene', year: 1888 },
	{ id: 'his_girl_friday', file: 'his_girl_friday.mp4', title: 'His Girl Friday', year: 1940 },
	{ id: 'suddenly', file: 'suddenly.mp4', title: 'Suddenly', year: 1954 }
];
const exact = (name: string) => name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const prefix = 'archive:';
const fid = -90;
const byId = new Map(works.map((work) => [prefix + work.id, work]));

export function archiveMovies(title: string, year: string): FileOption[] {
	if (!/^\d{4}$/.test(year)) return [];
	const name = exact(title);
	return works.filter((work) => work.year === Number(year) && [work.title, ...(work.aliases ?? [])].some((candidate) => exact(candidate) === name))
		.map((work) => ({ fid, name: work.title, size: '', quality: '', source: 'Internet Archive', shareKey: prefix + work.id }));
}

export function archiveStream(shareKey: string, file: number): string {
	const work = file === fid ? byId.get(shareKey) : undefined;
	return work ? `https://archive.org/download/${encodeURIComponent(work.id)}/${encodeURIComponent(work.file)}` : '';
}
