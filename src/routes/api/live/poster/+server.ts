import { SPORT_COLORS } from '$lib/live';
import { liveContinueGame } from '$lib/server/db/queries';
import type { RequestHandler } from './$types';

/**
 * A live game's Continue Watching poster (2:3): both teams' colors and logos, like the Live TV
 * thumbnails, so a watched game doesn't fall back to a plain placeholder. Logos are fetched once
 * and embedded in the SVG (an SVG loaded as an image can't fetch external pictures itself).
 */

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const logoCache = new Map<string, Promise<string>>();
const posterCache = new Map<string, string>();

const esc = (text: string) => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]!);
const hex = (value: unknown, fallback = '#3b4252') => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);

function logoData(url: string): Promise<string> {
	if (!url || !/^https?:\/\//i.test(url)) return Promise.resolve('');
	const kept = logoCache.get(url);
	if (kept) return kept;
	const work = (async () => {
		try {
			const response = await fetch(url, { headers: { Accept: 'image/*' }, signal: AbortSignal.timeout(4500) });
			const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
			const length = Number(response.headers.get('content-length')) || 0;
			if (!response.ok || !/^image\/(?:png|jpeg|webp|gif|svg\+xml)$/.test(type) || length > MAX_LOGO_BYTES) {
				await response.body?.cancel().catch(() => {});
				return '';
			}
			const bytes = Buffer.from(await response.arrayBuffer());
			if (!bytes.length || bytes.length > MAX_LOGO_BYTES) return '';
			return `data:${type};base64,${bytes.toString('base64')}`;
		} catch {
			return '';
		}
	})();
	logoCache.set(url, work);
	if (logoCache.size > 120) logoCache.delete(logoCache.keys().next().value!);
	return work;
}

const initials = (name: string) =>
	name.split(/\s+/).map((word) => word[0] ?? '').join('').toUpperCase().slice(0, 3) || '?';

function posterSvg(
	title: string,
	top: { name: string; color: string; logo: string },
	bottom: { name: string; color: string; logo: string }
): string {
	const label = (name: string) => esc(name.length > 22 ? `${name.slice(0, 21)}…` : name);
	const team = (name: string, logo: string, y: number, cy: number) => {
		const img = logo
			? `<image href="${logo}" x="155" y="${y}" width="290" height="290" preserveAspectRatio="xMidYMid meet"/>`
			: `<circle cx="300" cy="${cy}" r="118" fill="#ffffff" fill-opacity=".16"/><text x="300" y="${cy + 20}" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="64" font-weight="800" fill="#ffffff">${esc(initials(name))}</text>`;
		return `${img}<text x="300" y="${y < 400 ? 78 : 850}" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="30" font-weight="800" letter-spacing="1.2" fill="#ffffff" stroke="#000000" stroke-opacity=".55" stroke-width="4" paint-order="stroke" style="text-transform:uppercase">${label(name)}</text>`;
	};
	return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900" role="img" aria-label="${esc(title)}">
<defs>
	<linearGradient id="top" x1="0" y1="0" x2="1" y2="1">
		<stop offset="0" stop-color="${top.color}"/>
		<stop offset="1" stop-color="${top.color}"/>
		<stop offset="1" stop-color="#000000" stop-opacity=".38"/>
	</linearGradient>
	<linearGradient id="bottom" x1="1" y1="1" x2="0" y2="0">
		<stop offset="0" stop-color="${bottom.color}"/>
		<stop offset="1" stop-color="${bottom.color}"/>
		<stop offset="1" stop-color="#000000" stop-opacity=".38"/>
	</linearGradient>
	<radialGradient id="glow" cx="50%" cy="50%" r="50%">
		<stop offset="0" stop-color="#ffffff" stop-opacity=".2"/>
		<stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
	</radialGradient>
</defs>
<rect width="600" height="900" fill="#0c0e12"/>
<polygon points="0,0 600,0 600,390 0,470" fill="url(#top)"/>
<polygon points="0,470 600,390 600,900 0,900" fill="url(#bottom)"/>
<circle cx="300" cy="230" r="190" fill="url(#glow)"/>
<circle cx="300" cy="630" r="190" fill="url(#glow)"/>
<line x1="0" y1="470" x2="600" y2="390" stroke="#0c0e12" stroke-width="18"/>
${team(top.name, top.logo, 85, 230)}
${team(bottom.name, bottom.logo, 485, 630)}
<circle cx="300" cy="430" r="35" fill="#0c0e12"/>
<text x="300" y="440" text-anchor="middle" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="24" font-weight="800" letter-spacing="1" fill="#ffffff">VS</text>
</svg>`;
}

export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('game') ?? '';
	const game = id ? liveContinueGame(id) : null;
	if (!game) return new Response('Not found', { status: 404 });
	const rawTeams = game.art?.teams;
	const teams = Array.isArray(rawTeams) && rawTeams.length === 2 && rawTeams.every((team) => team && typeof team === 'object') ? rawTeams : null;
	const fallback = { name: game.title, color: SPORT_COLORS[game.sport] ?? '#3b4252', logo: '' };
	const top = teams ? teams[0] : fallback;
	const bottom = teams ? teams[1] : fallback;
	const key = `${game.id}|${top.logo}|${bottom.logo}|${top.color}|${bottom.color}|${game.title}`;
	let svg = posterCache.get(key);
	if (!svg) {
		const [topLogo, bottomLogo] = await Promise.all([logoData(top.logo), logoData(bottom.logo)]);
		svg = posterSvg(game.title, { name: top.name || game.title, color: hex(top.color, fallback.color), logo: topLogo }, { name: bottom.name || game.title, color: hex(bottom.color, fallback.color), logo: bottomLogo });
		if (posterCache.size >= 80) posterCache.delete(posterCache.keys().next().value!);
		posterCache.set(key, svg);
	}
	return new Response(svg, {
		headers: {
			'Content-Type': 'image/svg+xml; charset=utf-8',
			'Cache-Control': 'private, max-age=3600',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
