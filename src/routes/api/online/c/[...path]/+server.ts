import { error, json } from '@sveltejs/kit';
import { appLookFor, cloud, disconnectOnline, forgetOnlineAccount, forgetProfileAnswers, forgetSyncPlaces, keepFriendsAnswer, keepMe, lookSaved, setSyncProfile, syncSoon } from '$lib/server/online';
import { libraryProfiles, setLibraryProfile, syncLibrary } from '$lib/server/librarySync';
import { currentProfile } from '$lib/server/profile';
import { withNicknames } from '$lib/server/friendNicknames';
import { noteSongs } from '$lib/server/profileSongs';
import type { RequestHandler } from './$types';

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
	const data = withNicknames(profile, answer.data);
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
