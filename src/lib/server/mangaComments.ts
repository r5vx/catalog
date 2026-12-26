/**
 * What readers wrote on the manga sites, for "From the web" under the comments: about one chapter in the reader, about
 * the whole series on its page. Atsumaru and Weeb Central have them (MangaDot and Toonkotsu weren't looked at: both
 * begin with a browser check). The chapter is always found by its number on each site, never "the first one there".
 * (Until 2026-12-25 the reader showed the series' reviews under every chapter.)
 */
import { matchingChapter, type MangaChapter, type MangaTitle } from '../manga';
import { remembered } from './kept';
import { mangaCopyOn, mangaSeries } from './mangaCatalog';
import { mangaMetadata } from './mangaMetadata';
import { atsuJson, weebText } from './mangaProviders';
import { decodeText } from './pageText';
import { plainWriting } from './plainWriting';
import type { WebReview } from './webReviews';

export type MangaAsked = { title: string; year?: number; edition?: string; metaId?: number; chapter?: Pick<MangaChapter, 'number' | 'label'> };

/** "Episode 15" on one site is "Chapter 15" on another, with no number of its own in the list. */
const numberOf = ({ number, label }: Pick<MangaChapter, 'number' | 'label'>) => {
	const said = number ?? label.match(/^(?:chapter|episode|ch\.?|ep\.?)\s*(\d+(?:\.\d+)?)(?![\d.\w])/i)?.[1];
	return said === undefined ? null : Number(said);
};
export function sameChapter(chapters: MangaChapter[], wanted: Pick<MangaChapter, 'number' | 'label'>): MangaChapter | undefined {
	const exact = matchingChapter(chapters, { id: '', ...wanted });
	if (exact) return exact;
	const number = numberOf(wanted);
	const same = number === null ? [] : chapters.filter((one) => numberOf(one) === number);
	return same.length === 1 ? same[0] : undefined;
}

/** Each is ten or so. */
const PAGES = 3;
const MOST_WORDS = 1800;

/** The words by themselves: pictures and moving ones are left out, and a comment that was only one is nothing. */
function wordsOf(text: string) {
	const words = text
		.replace(/!\[[^\]\n]*\]\([^)\s]*\)/g, ' ')
		.replace(/https?:\/\/\S+\.(?:gif|mp4|webm|webp|avif|png|jpe?g)\S*/gi, ' ')
		.replace(/\|\|/g, '')
		.replace(/[ \t]+/g, ' ')
		.replace(/ *\n */g, '\n');
	return plainWriting(words).slice(0, MOST_WORDS);
}

/* ------------------------------------------------------------ Atsumaru */

type AtsuComment = {
	id?: string; content?: string; createdAt?: number; score?: number; spoiler?: boolean; removed?: boolean;
	user?: { usernameDisplay?: string } | null; replies?: AtsuComment[];
};

export function atsuComments(rows: unknown, url: string): WebReview[] {
	return (Array.isArray(rows) ? (rows as AtsuComment[]) : []).flatMap((row) => {
		if (!row?.id || typeof row.content !== 'string' || row.removed) return [];
		const body = wordsOf(row.content);
		if (!body) return [];
		return [{
			id: `atsumaru:${row.id}`, author: row.user?.usernameDisplay || 'Atsumaru', avatar: null, rating: null, body,
			spoiler: Boolean(row.spoiler) || /\|\|[^|]+\|\|/.test(row.content), at: Number(row.createdAt) || 0, source: 'Atsumaru', url,
			votes: Number(row.score) || 0, replies: atsuComments(row.replies, url)
		}];
	});
}

async function fromAtsumaru(copy: MangaTitle, chapter?: MangaChapter): Promise<WebReview[]> {
	const about: Record<string, string> = chapter ? { chapterId: chapter.id } : { mangaId: copy.id };
	const { section } = (await atsuJson('/api/comments/commentSections/getCommentSection', { ...about, create: 'false' })) as { section?: { id?: string; commentCount?: number } | null };
	if (!section?.id || !section.commentCount) return [];
	const url = chapter ? `https://atsu.moe/read/${copy.id}/${chapter.id}` : `https://atsu.moe/manga/${copy.id}`;
	const found: WebReview[] = [];
	let cursor = '';
	for (let page = 0; page < PAGES; page++) {
		const answer = (await atsuJson('/api/comments/v2/threads', { sectionId: section.id, maxDepth: '3', sort: 'top', ...(cursor && { cursor }) })
			// (What came before it is still there to show.)
			.catch(() => null)) as { comments?: unknown; nextCursor?: string | null } | null;
		found.push(...atsuComments(answer?.comments, url));
		if (!answer?.nextCursor) break;
		cursor = answer.nextCursor;
	}
	return found;
}

/* ------------------------------------------------------------ Weeb Central */

/** Its comments, and where the next ones are. */
export function weebComments(html: string, url: string): { comments: WebReview[]; next: string | null } {
	const comments = html.split(/<article\b[^>]*\bid="comment-(?=[0-9A-Z]{26}")/).slice(1).flatMap((part) => {
		const text = part.match(/<p\b[^>]*\bwhitespace-pre-wrap\b[^>]*>([^]*?)<\/p>/)?.[1] ?? '';
		const body = wordsOf(decodeText(text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')));
		if (!body) return [];
		return [{
			id: `weebcentral:${part.slice(0, 26)}`,
			author: decodeText(part.match(/\/users\/[^"]*"[^>]*>\s*<span\b[^>]*>([^<]+)</)?.[1] ?? '').trim() || 'Weeb Central',
			avatar: null, rating: null, body, spoiler: /<[^>]*spoiler/i.test(text),
			at: Date.parse(part.match(/\bdatetime="([^"]+)"/)?.[1] ?? '') || 0, source: 'Weeb Central', url,
			votes: Number(part.match(/\blikes:\s*(\d+)/)?.[1]) || 0, replies: []
		}];
	});
	const next = html.match(/\bhx-get="https:\/\/weebcentral\.com(\/comments\/contents\/[^"]*[?&](?:amp;)?cursor=[^"]*)"/)?.[1];
	return { comments, next: next ? decodeText(next) : null };
}

async function fromWeebCentral(copy: MangaTitle, chapter?: MangaChapter): Promise<WebReview[]> {
	const url = `https://weebcentral.com/${chapter ? `chapters/${chapter.id}` : `series/${copy.id}`}`;
	const found: WebReview[] = [];
	let path: string | null = `/comments/contents/${chapter ? chapter.id : copy.id.split('/')[0]}?content_type=${chapter ? 'chapter' : 'series'}`;
	for (let page = 0; path && page < PAGES; page++) {
		const html: string = await weebText(path).catch(() => '');
		const { comments, next } = weebComments(html, url);
		found.push(...comments);
		path = next;
	}
	return found;
}

/* ------------------------------------------------------------ both */

/** Most liked first; kept ten minutes. */
const ask = remembered(async (key: string): Promise<WebReview[]> => {
	const { title, year, edition, metaId, chapter } = JSON.parse(key) as MangaAsked;
	const metadata = mangaMetadata(title, year, metaId).catch(() => null);
	const from = async (source: 'atsumaru' | 'weebcentral', read: typeof fromAtsumaru) => {
		const copy = await mangaCopyOn(source, title, year, edition, metadata);
		if (!copy) return [];
		if (!chapter) return read(copy);
		const { chapters, pieces } = await mangaSeries(copy);
		const there = sameChapter([...chapters, ...pieces], chapter);
		return there ? read(copy, there) : [];
	};
	const found = (await Promise.all([from('atsumaru', fromAtsumaru), from('weebcentral', fromWeebCentral)].map((one) => one.catch(() => [] as WebReview[])))).flat();
	if (!found.length) throw new Error('none');
	return found.sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0) || b.at - a.at);
}, 10 * 60_000);

/** Nothing when neither site has it, or neither answers. */
export const mangaComments = ({ title, year, edition, metaId, chapter }: MangaAsked): Promise<WebReview[]> =>
	title ? ask(JSON.stringify({ title, year, edition, metaId, chapter })).catch(() => []) : Promise.resolve([]);
