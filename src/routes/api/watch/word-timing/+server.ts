import { json } from '@sveltejs/kit';
import { askWordTiming, currentWordJob, keepWordAnswer, nextWordJob, wordAnswer } from '$lib/server/wordTiming';
import type { DelayPlan } from '$lib/subtitleAlign';
import type { RequestHandler } from './$types';

/**
 * Subtitle timing by words (src/lib/server/wordTiming.ts).
 *   GET ?copy=&sub=          → { answer }   what's known for this copy and subtitle file
 *   POST { copy, sub, master, language, duration, again? } → { state: 'known' | 'asked' | 'none', answer }
 *                            (`again`: Retime, heard afresh)
 *   GET ?work=1              → { job }      for /word-timer
 *   GET ?key=&generation=   → { current } for /word-timer
 *   PUT { key, generation, plan, matches, heard, finished, done, why } from /word-timer
 */
export const GET: RequestHandler = async ({ url }) => {
	if (url.searchParams.has('work')) return json({ job: nextWordJob() });
	if (url.searchParams.has('generation')) return json({ current: currentWordJob(url.searchParams.get('key') ?? '', url.searchParams.get('generation') ?? '') });
	return json({ answer: wordAnswer(url.searchParams.get('copy') ?? '', url.searchParams.get('sub') ?? '', url.searchParams.get('language') ?? '', Number(url.searchParams.get('audio') ?? -1)) });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const copy = String(body?.copy ?? '');
	const sub = String(body?.sub ?? '');
	const master = String(body?.master ?? '');
	if (!body || !copy || !sub || !master) return json({ state: 'none', answer: null });
	const language = String(body.language ?? '');
	const audio = Number(body.audio ?? -1);
	const hint = body.hint as (DelayPlan & { fits: true }) | undefined;
	const validHint = hint?.fits === true && Number.isFinite(hint.rate) && hint.rate > 0 &&
		Array.isArray(hint.steps) && hint.steps.length > 0 && hint.steps.length <= 400 &&
		hint.steps.every((s) => s && Number.isFinite(s.from) && Number.isFinite(s.delay)) &&
		(hint.coverage === undefined || (Array.isArray(hint.coverage) && hint.coverage.length <= 400 &&
			hint.coverage.every((r) => r && Number.isFinite(r.from) && Number.isFinite(r.to))));
	const rendition = typeof body.rendition === 'string' ? body.rendition : undefined;
	const state = askWordTiming(copy, sub, master, language, Number(body.duration) || 0, audio, body.again === true, validHint ? hint : undefined, rendition);
	return json({ state, answer: state === 'none' ? null : wordAnswer(copy, sub, language, audio) });
};

export const PUT: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body?.key) return json({ ok: false });
	const ok = keepWordAnswer(String(body.key), String(body.generation ?? ''), {
		plan: (body.plan as never) ?? null,
		matches: Number(body.matches) || 0,
		heard: Number(body.heard) || 0,
		finished: Boolean(body.finished),
		done: Boolean(body.done),
		why: body.why ? String(body.why).slice(0, 200) : undefined,
		duration: Number(body.duration) > 0 ? Math.round(Number(body.duration)) : undefined,
		points: Array.isArray(body.points) ? (body.points as { t: number; off: number }[]).slice(0, 300).map((p) => ({ t: Math.round(Number(p.t) * 100) / 100, off: Math.round(Number(p.off) * 100) / 100 })) : undefined
	});
	return json({ ok });
};
