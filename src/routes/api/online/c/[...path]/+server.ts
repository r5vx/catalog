import { error, json } from '@sveltejs/kit';
import { appLookFor, cloud, disconnectOnline, forgetOnlineAccount, forgetProfileAnswers, forgetSyncPlaces, keepFriendsAnswer, keepMe, lookSaved, setSyncProfile, syncSoon } from '$lib/server/online';
import { libraryProfiles, setLibraryProfile, syncLibrary } from '$lib/server/librarySync';
import { currentProfile } from '$lib/server/profile';
import { withNicknames } from '$lib/server/friendNicknames';
import { noteSongs } from '$lib/server/profileSongs';
import { contentVisibility, type ContentVisibility } from '$lib/server/contentVisibility';
import { visibleFriendActivity, visibleFriendItems, visibleWatching } from '$lib/server/friendVisibility';
import type { ListCardInfo } from '$lib/lists';
import type { RequestHandler } from './$types';

type ListCard = ListCardInfo & { owner?: { id?: string } };
type PersonProfile = {
	favorites?: unknown[];
	recent?: unknown[];
	top?: unknown[];
	watched?: unknown[];
	topKinds?: Record<string, unknown[] | undefined>;
	watching?: { title?: string; type?: string; year?: string | number | null } | null;
	counts?: { total?: number; films?: number; shows?: number; anime?: number; rated?: number };
};
/** A friend's profile as the proxy returns it, with hidden manga/anime left out of its rows and counts. */
async function visiblePersonProfile(data: PersonProfile, visibility: ContentVisibility): Promise<PersonProfile> {
	if (!visibility.hideManga && !visibility.hideAnime) return data;
	const clean = async (items?: unknown[]) => (Array.isArray(items) ? visibleFriendItems(items as { key?: string; type?: string; anime?: unknown }[], visibility) : items);
	const [favorites, recent, top, watched, movies, shows] = await Promise.all([
		clean(data.favorites), clean(data.recent), clean(data.top), clean(data.watched),
		clean(data.topKinds?.movie), clean(data.topKinds?.tv)
	]);
	let counts = data.counts;
	if (counts && visibility.hideAnime && counts.anime) {
		// (The meeting point counts anime among both total and films/shows.)
		counts = { ...counts, total: Math.max(0, (counts.total ?? 0) - counts.anime) };
	}
	return {
		...data,
		...(data.favorites !== undefined ? { favorites } : {}),
		...(data.recent !== undefined ? { recent } : {}),
		...(data.top !== undefined ? { top } : {}),
		...(data.watched !== undefined ? { watched } : {}),
		...(data.topKinds ? { topKinds: { movie: movies, tv: shows, anime: visibility.hideAnime ? [] : data.topKinds.anime } } : {}),
		...(counts ? { counts } : {}),
		watching: await visibleWatching(data.watching, visibility)
	};
}

/** A public list's card, with hidden manga/anime left out of its count and posters. */
async function visibleListCard(profile: number, card: ListCard, owner: string, visibility: ContentVisibility): Promise<ListCard> {
	if (!owner || !card.count || !/^[a-z0-9]{8,24}$/.test(card.id)) return card;
	const answer = await cloud<{ items?: { key?: string; type?: string; poster?: string }[] }>(`/v1/people/${owner}/lists/${card.id}`, { profile }).catch(() => null);
	const items = answer?.ok ? answer.data?.items : null;
	if (!Array.isArray(items)) return card;
	const shown = await visibleFriendItems(items, visibility);
	if (shown.length === items.length) return card;
	return { ...card, count: shown.length, posters: shown.map((one) => one.poster ?? '').filter((one) => /^https:\/\//.test(one)).slice(0, 5) };
}

/**
 * The pages' way to the meeting point (src/lib/server/online.ts), as the profile that's asking:
 * friends, watching together, joining an account. The house's key never leaves this server, and
 * only the addresses listed here are passed on.
 */
const ALLOWED: [string, RegExp][] = [
	['PUT', /^me$/],
	['POST', /^account\/delete$/],
	['POST', /^link\/(code|join|recovery)$/],
	['POST', /^google\/start$/],
	['GET', /^friends$/],
	['POST', /^friends\/(code|add|request|unrequest|answer)$/],
	['DELETE', /^friends\/[A-Z0-9]{16}$/],
	['GET', /^friends\/[A-Z0-9]{16}\/friends$/],
	['GET', /^activity$/],
	['GET', /^seen$/],
	['PUT', /^profile$/],
	['PUT', /^privacy$/],
	['GET', /^people\/[A-Z0-9]{16}\/(profile|library|lists)$/],
	['GET', /^lists$/],
	['GET', /^messages$/],
	['POST', /^messages$/],
	['GET', /^messages\/threads$/],
	['GET', /^messages\/with\/[A-Z0-9]{16}$/],
	['POST', /^messages\/read$/],
	['POST', /^rooms$/],
	['GET', /^rooms\/[A-Z0-9]{6}$/],
	['POST', /^rooms\/[A-Z0-9]{6}\/(join|leave)$/],
	['PUT', /^rooms\/[A-Z0-9]{6}\/state$/]
];

/** Watch-together invites to one friend: one at a time, then a one-minute gap (same as the Worker). */
const INVITE_GAP = 60_000;
const INVITE_TEXT = /^Watch together with me: room [A-Z0-9]{6}$/;
const inviteAt = new Map<string, number>();
const inviting = new Set<string>();

const pass: RequestHandler = async ({ request, params, url }) => {
	const path = params.path ?? '';
	if (!ALLOWED.some(([method, shape]) => method === request.method && shape.test(path))) return error(404, 'No such address');
	const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.json().catch(() => ({}));
	const profile = currentProfile();
	let inviteKey = '';
	if (request.method === 'POST' && path === 'messages' && body?.to && !body?.room && typeof body.text === 'string' && INVITE_TEXT.test(body.text.trim())) {
		inviteKey = `${profile}:${body.to}`;
		if (inviting.has(inviteKey) || Date.now() - (inviteAt.get(inviteKey) ?? 0) < INVITE_GAP) {
			return json({ error: 'You already invited this friend. Try again in a few minutes.' }, { status: 429 });
		}
		inviting.add(inviteKey);
	}
	// A profile save carries this computer's whole look, pictures' numbers included (the page only
	// knows its colors and fonts), so it never takes the background or logo away from friends.
	const look = path === 'profile' && body?.nameStyle?.appLook ? await appLookFor(profile) : null;
	if (look) body.nameStyle.appLook = look;
	const answer = await cloud(`/v1/${path}${url.search}`, { method: request.method, body, profile }).finally(() => {
		if (inviteKey) inviting.delete(inviteKey);
	});
	if (!answer.ok) return json({ error: answer.error }, { status: answer.status || 502 });
	if (inviteKey) inviteAt.set(inviteKey, Date.now());
	if (look) lookSaved(profile, look);
	if (path === 'account/delete') {
		disconnectOnline(profile);
		setSyncProfile(profile, false);
		await setLibraryProfile(profile, false);
		forgetOnlineAccount(profile);
		return json({ ok: true });
	}
	// Friends' nicknames (kept on this computer) instead of the names they picked.
	let data = withNicknames(profile, answer.data);
	// Hiding manga/anime also hides them from friends' watched-lately feed and what they're watching
	// now (the sender's type only says show/film, so TMDB is asked once per title and kept).
	if (request.method === 'GET' && (path === 'activity' || path === 'friends')) {
		const visibility = contentVisibility();
		if (path === 'activity') data = await visibleFriendActivity(data as { friends?: unknown }, visibility);
		else {
			const friends = (data as { friends?: { watching?: { title?: string; type?: string; year?: string | number | null } | null }[] }).friends;
			if (Array.isArray(friends) && (visibility.hideManga || visibility.hideAnime)) {
				const shown = await Promise.all(friends.map(async (friend) => friend.watching ? { ...friend, watching: await visibleWatching(friend.watching, visibility) } : friend));
				data = { ...(data as Record<string, unknown>), friends: shown };
			}
		}
	}
	// Friends' public list cards: their counts and posters don't show hidden manga/anime either.
	const listsOf = request.method === 'GET' ? (path === 'lists' ? ['', ''] : path.match(/^people\/([A-Z0-9]{16})\/lists$/)) : null;
	if (listsOf) {
		const visibility = contentVisibility();
		const cards = (data as { lists?: ListCard[] }).lists;
		if ((visibility.hideManga || visibility.hideAnime) && Array.isArray(cards)) {
			const shown = await Promise.all(cards.map((card) => visibleListCard(profile, card, listsOf[1] || card.owner?.id || '', visibility)));
			data = { ...(data as Record<string, unknown>), lists: shown };
		}
	}
	// A friend's profile and library through the proxy: hidden manga/anime rows are left out too.
	if (request.method === 'GET') {
		const visibility = contentVisibility();
		if (path.match(/^people\/[A-Z0-9]{16}\/profile$/) && (visibility.hideManga || visibility.hideAnime)) {
			data = await visiblePersonProfile(data as PersonProfile, visibility);
		} else if (path.match(/^people\/[A-Z0-9]{16}\/library$/) && (visibility.hideManga || visibility.hideAnime)) {
			const library = data as { items?: unknown[]; total?: number };
			if (Array.isArray(library.items)) {
				const shown = await visibleFriendItems(library.items as { key?: string; type?: string; anime?: unknown }[], visibility);
				const removed = library.items.length - shown.length;
				data = {
					...library,
					items: shown,
					...(typeof library.total === 'number' && removed ? { total: Math.max(0, library.total - removed) } : {})
				};
			}
		}
	}
	// Kept, so the Friends page can show them at once next time it opens.
	if (request.method === 'GET' && (path === 'friends' || path === 'activity')) keepFriendsAnswer(profile, path, data);
	// Who this profile is online, for the My profile button (a new name or picture shows there at once).
	if (path === 'friends' && request.method === 'GET') {
		keepMe(profile, (answer.data as { me?: unknown })?.me);
		noteSongs(profile, { friends: (answer.data as { friends?: [] })?.friends ?? [] });
	}
	if (path === 'profile') noteSongs(profile, { mine: body });
	if (path === 'me') keepMe(profile, (answer.data as { account?: unknown })?.account);
	// A change (profile, privacy, friends): profile pages are asked afresh, not shown from what was kept.
	if (request.method !== 'GET') forgetProfileAnswers(profile);
	// Joined another computer's person by code: both syncs start over for this profile.
	if (path === 'link/join') {
		forgetSyncPlaces(profile);
		keepMe(profile, (answer.data as { account?: unknown })?.account);
		syncSoon(profile, 500);
		if (libraryProfiles().includes(profile)) void syncLibrary(profile).catch(() => {});
	}
	return json(data);
};

export const GET = pass;
export const POST = pass;
export const PUT = pass;
export const DELETE = pass;
