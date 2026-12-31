// node scripts/dev/audit-fixes-test.mjs
// Offline checks for the non-torrent audit fixes (owner isolation, online Worker source, Roku/Android/
// Electron, updater scripts, TV episode years, Anime Skip, recommendations, Live channels, manga).
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadTs } from './load-ts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
let passed = 0;
const check = (name, test) => {
	test();
	passed++;
	console.log(`ok   ${name}`);
};

/* ---- A: owner isolation, storage, backups, UI races ---- */
{
	const profile = read('src/lib/server/profile.ts');
	const hooks = read('src/hooks.server.ts');
	const youtube = read('src/lib/server/youtubePhone.ts');
	check('remote phone/TV without a valid profile never acts as the owner', () => {
		assert.match(profile, /export const NO_PROFILE = -1/);
		assert.match(hooks, /function remoteProfile\(event: RequestEvent\): number/);
		assert.match(hooks, /return local \? \(chosenProfile\(event\) \?\? MAIN_PROFILE\) : remoteProfile\(event\)/);
		assert.match(hooks, /if \(who === NO_PROFILE && !pickingProfileAllowed\(event\.url\.pathname\)\)/);
		assert.match(hooks, /fromTv \? '\/tv\/profiles'/);
		assert.match(hooks, /Pick who is watching first\./);
		assert.match(youtube, /return listProfiles\(\)\.length > 1 \? NO_PROFILE : MAIN_PROFILE/);
		assert.match(youtube, /profile === NO_PROFILE \|\| busy\.has\(profile\)/);
	});
	check('/api/rematch is owner-only', () => {
		const rematch = read('src/routes/api/rematch/+server.ts');
		assert.match(rematch, /import \{ requireOwner \} from '\$lib\/server\/ownerSession'/);
		assert.match(rematch, /requireOwner\(cookies\)/);
	});
	check('deleted profiles withdraw their cloud lists, queued in settings', () => {
		const lists = read('src/lib/server/listsOnline.ts');
		const settings = read('src/lib/server/settings.ts');
		const route = read('src/routes/api/profiles/+server.ts');
		assert.match(settings, /onlineListWithdraw\?: string/);
		assert.match(lists, /export async function withdrawLists\(profile: number\)/);
		assert.match(lists, /'\/v1\/lists\/mine'/);
		assert.match(lists, /i \+= 90/);
		assert.match(lists, /for \(const profile of withdrawQueue\(\)\)/);
		assert.match(route, /void withdrawLists\(id\)/);
	});
	check('notifications-cleared survives cache cleanup', () => {
		const storage = read('src/lib/server/storage.ts');
		assert.match(storage, /'notifications-cleared', 'game-cycle1'/);
	});
	check('Friends page keeps cleared notifications in its history', () => {
		const route = read('src/routes/api/notifications/+server.ts');
		const page = read('src/routes/+page.svelte');
		const history = read('src/lib/FriendsNotices.svelte');
		const store = read('src/lib/notices.svelte.ts');
		assert.match(route, /const all = url\.searchParams\.get\('all'\) === '1';/);
		assert.match(route, /const visible = all \? listed : listed\.filter\(\(item\) => !cleared\.has\(Number\(item\.id\)\)\);/);
		assert.match(route, /cleared: cleared\.has\(Number\(item\.id\)\)/);
		assert.match(page, /<OnlineFriends initial=\{data\.friendsStart\} \/>[\s\S]*?<FriendsNotices \/>[\s\S]*?<FriendsFeed /);
		assert.match(history, /fetch\('\/api\/notifications\?all=1'\)/);
		assert.match(history, /class:cleared=\{item\.cleared\}/);
		assert.match(history, /Cleared from Home/);
		assert.match(store, /export async function noticeRead\(id\?: number, wasUnread = false\): Promise<boolean>/);
		assert.match(store, /notices\.unread = id \? Math\.max\(0, notices\.unread - \(tookUnread \? 1 : 0\)\) : 0;/);
	});
	check('comment likes notify and notifications can be deleted permanently', () => {
		const worker = read('cloud/src/worker.js');
		const comments = read('src/routes/api/comments/+server.ts');
		const section = read('src/lib/CommentsSection.svelte');
		const route = read('src/routes/api/notifications/+server.ts');
		const store = read('src/lib/notices.svelte.ts');
		const home = read('src/lib/HomeNotifications.svelte');
		const history = read('src/lib/FriendsNotices.svelte');
		assert.match(worker, /comment\.account !== account\.id/);
		assert.match(worker, /comment\.account, account\.id, 'like'/);
		assert.match(worker, /DELETE FROM notifications WHERE kind = 'like' AND comment_id = \? AND from_account = \?/);
		assert.match(worker, /DELETE FROM notifications WHERE kind = 'like' AND comment_id IN \(SELECT id FROM comments WHERE id = \? AND account = \? AND deleted = 1\)/);
		assert.match(worker, /const delNote = path\.match/);
		assert.match(worker, /DELETE FROM notifications WHERE id = \? AND to_account = \?/);
		assert.match(comments, /const context = \{/);
		assert.match(comments, /body: context \}/);
		assert.match(section, /const context = \{ id: c\.id, title, poster: poster \?\? '', href:/);
		assert.match(route, /export const DELETE: RequestHandler/);
		assert.match(route, /cloud\(`\/v1\/notifications\/\$\{id\}`, \{ method: 'DELETE', profile \}\)/);
		assert.match(store, /notice\.kind === 'like' \? 'liked your comment on'/);
		assert.match(store, /export async function noticeDelete\(id: number, wasUnread = false\): Promise<boolean>/);
		assert.match(home, /oncontextmenu=\{\(event\) => cardMenu\(event, item\)\}/);
		assert.match(home, /label: 'Delete permanently'/);
		assert.match(history, /oncontextmenu=\{\(event\) => openMenu\(event, item\)\}/);
		assert.match(history, /class="delete-btn"/);
		assert.match(history, /noticeDelete\(item\.id, !item\.seen\)/);
	});
	check('feedback from the player sends a report with what was written', () => {
		const player = read('src/lib/WatchPlayer.svelte');
		const report = read('src/routes/api/online/report/+server.ts');
		const owner = read('src/routes/settings/owner/Reports.svelte');
		assert.match(player, /function openFeedback\(\)/);
		assert.match(player, /kind: 'feedback'/);
		assert.match(player, /title: message\.replace\(/);
		assert.match(player, /class="feedback-text"/);
		assert.match(player, /title="Send feedback"/);
		assert.match(player, /onclick=\{openFeedback\}/);
		assert.match(player, /details: \{[\s\S]*?message,/);
		assert.match(report, /body\?\.kind === 'feedback'/);
		assert.match(owner, /feedback: 'Feedback'/);
	});
	check('backups include extras_answered, profile choices, media/fonts and WAL guidance', () => {
		const tables = read('src/lib/server/backupTables.ts');
		const restore = read('src/lib/server/restoreBackup.ts');
		const script = read('scripts/backup.mjs');
		const restoreScript = read('scripts/restore.mjs');
		const context = read('CATALOG_CONTEXT.md');
		assert.match(tables, /key: 'extrasAnswered'/);
		assert.match(tables, /key: 'profileChoices'/);
		assert.match(tables, /key GLOB '\$\{kind\}\|\*'/);
		assert.match(restore, /DELETE FROM \$\{name\(table\)\}\$\{where \? ` WHERE \$\{where\}` : ''\}/);
		assert.match(script, /library\.db-wal/);
		assert.match(script, /\*\*media\/\*\*/);
		assert.match(restoreScript, /cpSync\(from, to, \{ recursive: true, force: false, errorOnExist: false \}\)/);
		assert.match(context, /\| `fonts\/` \|/);
		assert.match(context, /library\.db-wal/);
	});
	check('storage settings actions are owner-only, with a translated message', () => {
		const page = read('src/routes/settings/library/+page.server.ts');
		assert.match(page, /Only the owner profile can change this\./);
		assert.equal((page.match(/const denied = storageDenied\(\);\s*if \(denied\) return denied;/g) || []).length, 4);
	});
	check('note link box allows long URLs; watch-order progress is keyed per season item', () => {
		const confirm = read('src/lib/confirm.svelte.ts');
		const dialog = read('src/lib/ConfirmDialog.svelte');
		const editor = read('src/lib/NoteEditor.svelte');
		const orders = read('src/routes/orders/[slug]/+page.svelte');
		assert.match(confirm, /maxLength\?: number/);
		assert.match(dialog, /maxlength=\{open\.input\.maxLength \?\? 40\}/);
		assert.match(editor, /maxLength: 2000/);
		assert.match(orders, /\.\.\.changed\[item\.key\]/);
		assert.match(orders, /\[item\.key\]: now/);
	});
	check('UI race fixes are in place', () => {
		assert.match(read('src/lib/FriendsView.svelte'), /titles = \[\];/);
		const reports = read('src/routes/settings/owner/Reports.svelte');
		assert.match(reports, /asked !== bodyAsk \|\| open !== report\.id/);
		const personal = read('src/routes/settings/personalization/+page.svelte');
		assert.match(personal, /let hiddenSorts = \$state/);
		assert.match(personal, /hiddenSorts = \[\.\.\.sortsConfirmed\]/);
		assert.match(read('src/routes/browse/+page.svelte'), /if \(gen !== actorGen\) return;/);
		assert.match(read('src/routes/entry/[id]/+page.svelte'), /seenEntry && data\.entry !== seenEntry/);
		const releaseDate = read('src/routes/api/release-date/+server.ts');
		assert.match(releaseDate, /fetchDetails\(source, id\)/);
		assert.doesNotMatch(releaseDate, /getOrderCache/);
		assert.match(read('src/lib/TagFilter.svelte'), /onclear/);
		assert.match(read('src/routes/+page.svelte'), /function clearTagFilters/);
		const play = read('src/routes/settings/playback/+page.svelte');
		assert.match(play, /else autoSolve = autoSolveConfirmed/);
		assert.match(play, /else noOverlay = overlayConfirmed/);
		assert.match(play, /discordLocal\.override = before/);
		assert.match(read('src/routes/friends/[id]/Profile.svelte'), /if \(asked !== songSearchAsk\) return;/);
	});
}

/* ---- B: cloud Worker source (pending deploy) and local online state ---- */
{
	const worker = read('cloud/src/worker.js');
	check('Worker hides a private profile’s watching, closed look pictures, expired room auth', () => {
		assert.match(worker, /r\.what && r\.status !== 'invisible' && !r\.hide_profile \? JSON\.parse\(r\.what\) : null/);
		assert.match(worker, /lookOf\(lookRow\?\.name_style\)\?\.appLook\?\.closed === true/);
		assert.match(worker, /SELECT 1 FROM room_members WHERE code = \? AND account = \? AND at > \?/);
		assert.match(worker, /SELECT 1 FROM room_members WHERE code = \? AND account = \? AND at > \?/);
	});
	check('Worker list sends have their own rate bucket, watched reset at 300 works, recovery codes rotate', () => {
		assert.match(worker, /allowed\(env, `list:\$\{account\.id\}`, 40\)/);
		assert.match(worker, /items\.length <= 300 \? new Set\(items\.map/);
		assert.match(worker, /DELETE FROM codes WHERE kind = 'recovery' AND account = \?/);
	});
	check('Google account switch resets local online caches/sync and share state', () => {
		const online = read('src/lib/server/online.ts');
		assert.match(online, /if \(before && before\.id !== next\.id\)/);
		assert.match(online, /forgetOnlineAccount\(profile\);\s*seenSent\.delete\(profile\)/);
		assert.match(online, /await shareSeen\(\);\s*await shareActivity\(\);/);
		assert.match(online, /m\.listsSoon\(profile, 300\)/);
		assert.match(online, /items\.length >= 300 \? items\.map/);
	});
	check('shared friend looks are sanitised; profile song cache only honours searched/own songs', () => {
		const custom = loadTs('src/lib/customTheme.ts');
		const look = loadTs('src/lib/look.ts');
		assert.equal(custom.customThemeFrom(null), null);
		assert.equal(custom.customThemeFrom({ paper: 'nope' }), null);
		const theme = custom.customThemeFrom({ paper: '#AABBCC', ink: 7 });
		assert.equal(theme.paper, '#aabbcc');
		assert.equal(theme.ink, '#e7ede9');
		assert.equal(look.lookFrom('x'), null);
		assert.deepEqual(look.lookFrom({ heading: 'inter', body: 'custom:abc', text: 110, posters: 125, badges: 'pill', motion: 'reduced', customFonts: [{ id: 'x' }] }), {
			heading: 'inter', body: '', text: 110, corners: '', badges: 'pill', posters: 125, motion: 'reduced', customFonts: []
		});
		const preview = read('src/lib/lookPreview.svelte.ts');
		assert.match(preview, /out\.customTheme = value\.customTheme == null \? null : customThemeFrom\(value\.customTheme\)/);
		assert.match(preview, /out\.look = value\.look == null \? null : lookFrom\(value\.look\)/);
		const songs = read('src/lib/server/profileSongs.ts');
		assert.match(songs, /export function noteSongSearch/);
		assert.match(songs, /export function searchedSong/);
		assert.match(read('src/routes/api/profile-song/+server.ts'), /noteSongSearch\(currentProfile\(\)/);
		const cache = read('src/routes/api/profile-song/cache/[id]/+server.ts');
		assert.match(cache, /const mine = isMySong\(id\) \|\| \(wantsMine && searchedSong\(currentProfile\(\), id\)\)/);
		assert.match(cache, /if \(wantsMine && !mine\) return json/);
	});
}

/* ---- C: download-ahead names, hianime race, Roku count, Animegg numbering ---- */
{
	const downloads = read('src/lib/server/episodeDownloads.ts');
	const rokuPlayer = read('roku/components/PlayerScreen.brs');
	check('Movy server-qualified download jobs match base share keys; Roku sends PATCH leftCopy', () => {
		assert.match(downloads, /jobCopy\.startsWith\(`\$\{copy\}:@`\)/);
		assert.match(rokuPlayer, /sub leavePlan\(\)/);
		assert.match(rokuPlayer, /"PATCH"\)/);
		assert.match(rokuPlayer, /leavePlan\(\)\s*\n\s*m\.plan = invalid/);
	});
	check('hianime failed cache entry only drops itself; Roku count uses every episode row; Animegg handles continuous numbering', () => {
		assert.match(read('src/lib/server/sources/hianime.ts'), /known\.get\(key\)\?\.result === result/);
		const rokuPlay = read('src/routes/api/roku/play/+server.ts');
		assert.match(rokuPlay, /const everyEpisode = found\.episodes\?\.episodes \?\? \[\]/);
		assert.match(rokuPlay, /everyEpisode\.filter\(\(ep\) => ep\.season === s\)/);
		const animegg = read('src/lib/server/sources/animegg.ts');
		assert.match(animegg, /Math\.min\(\.\.\.episodes\.map\(\(ep\) => ep\.number\)\) > 1 \? 0 : offset/);
		assert.match(animegg, /offset = base \+ last/);
	});
}

/* ---- D: Android TV, updater, Electron ---- */
{
	check('Android TV ignores repeated Back, blocks external navigation and guards the JS bridge', () => {
		const java = read('android/src/app/catalog/tv/MainActivity.java');
		assert.match(java, /if \(event\.getRepeatCount\(\) > 0\) return true;/);
		assert.match(java, /shouldOverrideUrlLoading\(WebView view, WebResourceRequest request\)/);
		assert.match(java, /shouldOverrideUrlLoading\(WebView view, String url\)/);
		assert.match(java, /if \(allowedPage\(url\)\) return false;\s*openExternal\(url\);\s*return true;/);
		assert.match(java, /private void openExternal\(String url\)/);
		assert.match(java, /url\.startsWith\("http:\/\/"\) \|\| url\.startsWith\("https:\/\/"\) \|\| url\.startsWith\("mailto:"\)/);
		assert.match(java, /android\.content\.Intent\.ACTION_VIEW/);
		assert.match(java, /scheme\.toLowerCase\(java\.util\.Locale\.ROOT\)/);
		assert.match(java, /if \(!onSetupPage\(\)\) return;/);
		assert.match(java, /String base = httpBase\(url\)/);
		assert.match(java, /if \(!onTrustedPage\(\)\) return;/);
		assert.match(java, /if \(!isServerUrl\(web\.getUrl\(\)\)\) return;/);
		assert.match(java, /!url\.equals\(origin \+ "\/catalog-tv\.apk"\)\) return;/);
	});
	check('stage-update builds with a throwaway library DB', () => {
		const stage = read('scripts/stage-update.mjs');
		assert.match(stage, /process\.env\.CATALOG_DB = join\(tmpdir\(\), 'catalog-build', 'library\.db'\);/);
	});
	check('release clears all of dist-release, verifies a fresh exe, retries same version and keeps Mac/Linux assets', () => {
		const release = read('scripts/release.mjs');
		assert.match(release, /rmSync\(join\(root, OUT\), \{ recursive: true, force: true \}\)/);
		assert.match(release, /statSync\(exeFile\)\.mtimeMs < packagingStarted - 2000/);
		assert.match(release, /if \(next === previous\)/);
		assert.match(release, /againTitle && againBody\) return \{ title: againTitle, body: againBody, reused: true \}/);
		assert.match(release, /refs\/tags\/v\$\{next\}/);
		assert.match(release, /name\.startsWith\(`Catalog-\$\{next\}-mac\.`\)/);
		assert.match(release, /name === 'latest-linux\.yml'/);
	});
	check('apply-update cleanup failure still relaunches; move-install scripts stay in private userData', () => {
		assert.match(read('scripts/apply-update.mjs'), /try \{\s*if \(aside && existsSync\(aside\)\) rmSync\(aside, \{ recursive: true, force: true \}\);\s*\} catch \{/);
		assert.match(read('scripts/apply-update.mjs'), /\.previous-\$\{Date\.now\(\)\}/);
		assert.match(read('scripts/release.mjs'), /## \$\{next\} — \$\{today\} — \$\{title\}/);
		assert.match(read('src/lib/server/whatsnew.ts'), /heading\.split\(\/\\s\+\[—–-\]\\s\+\//);
		const move = read('electron/moveInstall.cjs');
		assert.match(move, /const \{ app, net \} = require\('electron'\)/);
		assert.match(move, /fs\.mkdtempSync\(path\.join\(privateRoot, 'move-'\)\)/);
		assert.doesNotMatch(move, /os\.tmpdir\(\), 'catalog-move'/);
	});
	check('Electron main window guards navigation/IPC origin and default-session permissions', () => {
		const main = read('electron/main.cjs');
		assert.match(main, /const ownAddress = \(url\) =>/);
		assert.match(main, /senderFrame\?\.url && ownAddress\(senderFrame\.url\)/);
		assert.match(main, /window\.webContents\.on\('will-navigate', \(event, target\) => keepMainWindow\(event, target\)\)/);
		assert.match(main, /window\.webContents\.on\('will-redirect'/);
		assert.match(main, /const ALLOWED_PERMISSIONS = new Set\(\['notifications', 'fullscreen', 'clipboard-sanitized-write', 'keyboardLock', 'mediaKeySystem'\]\)/);
		assert.match(main, /if \(!contents\) return Boolean\(requesting && ownAddress\(requesting\)\);/);
		assert.match(main, /session\.defaultSession\.setPermissionRequestHandler/);
		assert.match(main, /session\.defaultSession\.setPermissionCheckHandler/);
	});
	check('Roku player callbacks check closing/current request and onClosing invalidates every ask', () => {
		const player = read('roku/components/PlayerScreen.brs');
		for (const ask of ['youtubeAsk', 'replayAsk', 'gameAsk', 'liveFormatAsk']) {
			assert.match(player, new RegExp(`m\\.${ask} = api\\(`));
			assert.match(player, new RegExp(`m\\.${ask} = invalid`));
		}
		assert.match(player, /if m\.top\.closing or not isCurrentRequest\(event, m\.youtubeAsk\) then return/);
		assert.match(player, /if m\.top\.closing or not isCurrentRequest\(event, m\.replayAsk\) then return/);
		assert.match(player, /if m\.top\.closing or not isCurrentRequest\(event, m\.gameAsk\) then return/);
		assert.match(player, /if m\.top\.closing or not isCurrentRequest\(event, m\.liveFormatAsk\) then return/);
	});
}

/* ---- F: TV years, Anime Skip remakes, recommendations, Live channels, manga ---- */
{
	check('showSeasons/episodeRatings resolve AniList remakes with the year', () => {
		const tv = read('src/lib/server/tvEpisodes.ts');
		assert.match(tv, /showSeasons\(source: string, id: string, title: string, year\?: number \| string \| null\)/);
		assert.match(tv, /fetchDetails\('anilist', id\.replace\(\/\^anilist:\/, ''\)\)/);
		assert.match(tv, /tmdbShow\(title, wantedYear\)/);
		assert.match(read('src/routes/api/episodes/+server.ts'), /showSeasons\(source, id, title, year\)/);
		assert.match(read('src/lib/server/episodeRatings.ts'), /episodeRatings\(source: string, id: string, title: string, year\?:/);
		assert.match(read('src/routes/api/episode-ratings/+server.ts'), /episodeRatings\(source, id, title, year\)/);
		assert.match(read('src/lib/EpisodeRatings.svelte'), /if \(year\) params\.set\('year', String\(year\)\)/);
		assert.match(read('src/routes/title/[source]/[id]/+page.svelte'), /<EpisodeRatings[^>]*year=\{details\.year\}/);
		assert.match(read('src/routes/entry/[id]/+page.svelte'), /<EpisodeRatings[^>]*year=\{entry\.year\}/);
		assert.match(read('src/routes/api/roku/title/+server.ts'), /showSeasons\(source, id, entry\?\.title \?\? details\.title, details\.year\)/);
		assert.match(read('src/routes/api/roku/season/+server.ts'), /showSeasons\(get\('source'\), get\('id'\), title, get\('year'\)\)/);
	});
	check('Anime Skip separates same-named remakes by year and keeps later franchise seasons', () => {
		const skip = read('src/lib/server/metadata/animeskip.ts');
		assert.match(skip, /externalLinks \{ service serviceId \}/);
		assert.match(skip, /async function anilistYears/);
		assert.match(skip, /const SEASON_MARK =/);
		assert.match(skip, /animeskip\|\$\{normalize\(title\)\}\|\$\{year\}/);
		assert.match(skip, /const bareName =/);
		assert.match(skip, /Math\.abs\(startYear - asked\) <= 1/);
		for (const fn of ['animeSkipCut', 'animeSkipTimes', 'animeSkipMixed']) assert.match(skip, new RegExp(`${fn}\\([^)]*year = ''`));
		const route = read('src/routes/api/watch/skip-times/+server.ts');
		assert.match(route, /animeSkipTimes\(title, season, number, episode, duration, year\)/);
		assert.match(route, /animeSkipMixed\(title, season, number, episode, year\)/);
		assert.match(route, /animeSkipCut\(title, season, number, episode, duration, year\)/);
	});
	check('More Like This recomputes release status; Live Channels falls back when home country has none', () => {
		const recs = read('src/lib/server/recommendations.ts');
		assert.match(recs, /releaseDate: string/);
		assert.match(recs, /const key = `tmdb-profile2\|\$\{type\}\|\$\{id\}`/);
		assert.match(recs, /p\.released = Boolean\(p\.releaseDate && p\.releaseDate <= today\(\)\)/);
		assert.match(read('src/routes/api/live/guide/+server.ts'), /home && channels\.some\(\(c\) => c\.country === home\) \? home : ''/);
		const live = read('src/routes/live/+page.svelte');
		assert.match(live, /return \(guide\?\.channels \?\? \[\]\)\.some\(\(c\) => c\.country === wanted\) \? wanted : ''/);
	});
	check('MangaDex Browse retries covers after failed batch; manga status/furthest-read respect year', () => {
		const browse = read('src/lib/server/mangaDexBrowse.ts');
		assert.match(browse, /const VOL1_MISS_TTL = 15 \* 60_000/);
		assert.match(browse, /for \(const id of ids\) answered\.add\(id\)/);
		assert.match(browse, /if \(!answered\.has\(m\.id\)\) \{\s*complete = false;\s*continue;/);
		assert.match(browse, /if \(coversComplete\)/);
		const manga = read('src/lib/server/mangaProgress.ts');
		assert.match(manga, /function statusOfPicks\(picks: StatusPick\[\], name: string, year\?: number \| null\)/);
		assert.match(manga, /export function mangaLibraryStatus\(title: string, year\?: number \| null\)/);
		assert.match(manga, /export function furthestRead\(series: string\)/);
		assert.match(manga, /COALESCE\(json_extract\(series, '\$\[2\]'\), ''\)=\?/);
		assert.match(manga, /json_extract\(series, '\$\[1\]'\) IS NULL OR \? IS NULL OR json_extract\(series, '\$\[1\]'\)=\?/);
		assert.match(read('src/routes/manga/[title]/+page.server.ts'), /mangaLibraryStatus\(title, year\)/);
		const mangaPage = read('src/routes/manga/[title]/+page.svelte');
		assert.match(mangaPage, /class="yes active pending"/, 'the source checked while others are still loading is a full pill');
		assert.match(mangaPage, /\.source-checks li\.yes\.pending \{ padding: 4px 11px; white-space: nowrap; \}/, 'it has a pill\'s padding, not the inner button\'s zero padding');
	});
}

/* ---- H: Movy & 7Movies live answers, faster captions, readable Show more ---- */
{
	check('7Movies asks Rigel and plays its direct MP4s through the relay without a Referer', () => {
		const vidrift = read('src/lib/server/sources/vidrift.ts');
		const relay = read('src/routes/api/watch/relay/+server.ts');
		const hosts = read('src/lib/server/relayHosts.ts');
		const link = read('src/lib/server/streamLink.ts');
		assert.match(vidrift, /export const RIGEL_HEADERS = \{ 'User-Agent': UA \}/);
		assert.match(vidrift, /function providerLanes\(/);
		assert.match(vidrift, /meta\.rigel === 2/);
		assert.match(vidrift, /async function isDirectFile\(/);
		assert.match(vidrift, /async function usableStream\(/);
		assert.match(relay, /kind === 'rigel' \? RIGEL_HEADERS/);
		assert.match(relay, /kind !== 'rigel' && playsDirect\(full\)/);
		assert.match(hosts, /'vidrift' \| 'rigel'/);
		assert.match(hosts, /if \(known === 'rigel'\) return 'rigel'/);
		assert.match(link, /found\.provider === 'rigel' \? '~rg'/);
		assert.match(link, /const direct = found\.direct \?\? !isHlsAddress\(found\.url\)/);
	});
	check('Movy reads its seeded encrypted API, asks every server at once and keeps failures as no answer', () => {
		const movy = read('src/lib/server/sources/movy.ts');
		assert.match(movy, /export function decryptMovy\(/);
		assert.match(movy, /const MAGIC = \[109, 118, 109, 49\]/);
		assert.match(movy, /fetch\(`\$\{API\}\/seed\?mediaId=\$\{mediaId\}`/);
		assert.match(movy, /const SERVER_TIMEOUT = 12_000/);
		assert.match(movy, /function askServers\(/);
		assert.match(movy, /movySeed\(what\.id, signal, true\)/);
		assert.doesNotMatch(movy, /electronMovyFind/);
		assert.match(movy, /summary\.seedFailed \|\| summary\.failed > 0/);
		const link = read('src/lib/server/streamLink.ts');
		assert.match(link, /const direct = !dash && !isHlsAddress\(playlist\)/);
		assert.match(link, /direct \? '&direct=1' : ''/);
	});
	check('caption maker keeps the single-thread Whisper worker as a quiet fallback, without cross-origin isolation', () => {
		const worker = read('src/lib/captionWorker.ts');
		const page = read('src/routes/caption-maker/+page.svelte');
		const serverLoad = read('src/routes/caption-maker/+page.server.ts');
		assert.match(worker, /wasm\.numThreads = 1/);
		assert.match(worker, /env\.useBrowserCache = true/);
		assert.match(worker, /self\.onmessage/);
		assert.match(worker, /'Xenova\/whisper-tiny\.en'/);
		assert.match(worker, /'Xenova\/whisper-base\.en'/);
		assert.match(worker, /'tiny-multi': 'Xenova\/whisper-tiny'/);
		assert.match(page, /new Worker\(new URL\('\.\.\/\.\.\/lib\/captionWorker\.ts', import\.meta\.url\)/);
		assert.match(page, /worker\.postMessage\(\{ kind: 'ready', model \}\)/);
		assert.match(page, /worker\.postMessage\(\{ id, audio: samples\.buffer, model,/);
		assert.match(page, /async function chooseEngine/);
		assert.match(page, /\/api\/watch\/auto-captions\?model=1/);
		assert.doesNotMatch(serverLoad, /Cross-Origin-Embedder-Policy/);
		const api = read('src/routes/api/watch/auto-captions/+server.ts');
		assert.doesNotMatch(api, /url\.searchParams\.has\('memory'\)/);
		assert.match(api, /onThisComputer/);
		assert.match(api, /allowedCaptionUrl\(/);
		assert.match(page, /fallbackQueue = run\.catch/);
		assert.doesNotMatch(page, /GROUP_PIECES/);
	});
	check('captioned "Show more" is a distinct action button, not another subtitle row', () => {
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /class="popup-item show-more-subs"/);
		assert.match(player, /\.show-more-subs \{[\s\S]*?border: 1px solid color-mix/);
		assert.match(player, /\.show-more-subs \{[\s\S]*?font-weight: 700/);
		assert.doesNotMatch(player, /class="popup-item more-languages" onclick=\{\(\) => \(allSubsShown = true\)\}/);
	});
}

/* ---- I: South Park on 7Movies (Rigel leading) and word-timer memory (reports #374-#377) ---- */
{
	check('7Movies plays Rigel first when boot meta says rigel=2, before BigBang HLS', () => {
		const vidrift = read('src/lib/server/sources/vidrift.ts');
		const request = vidrift.slice(vidrift.indexOf('async function requestStream'), vidrift.indexOf('export async function checkVidrift'));
		assert.match(request, /let rigelTried = false;/);
		assert.match(request, /meta\.rigel === 2 && meta\.playbackToken/);
		assert.match(request, /playableStream\(what, meta\.playbackToken, meta, \(\) => STREAM_BUDGET - 1200 - \(Date\.now\(\) - started\), \['rigel'\]\)/);
		assert.ok(request.indexOf("meta.rigel === 2") < request.indexOf('meta.bigbangUrl'), 'leading Rigel is tried before BigBang');
		assert.match(request, /const lanes = rigelTried \? providerLanes\(meta, what\.kind\)\.filter\(\(name\) => name !== 'rigel'\) : undefined;/);
	});
	check('player still/frozen watches start over at every seek and keep the unstick step progressing', () => {
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /let seekSerial = 0;/);
		assert.match(player, /let userSeekSerial = 0;/);
		assert.match(player, /const userSeeked = userSeekSerial !== seenUserSeek;/);
		assert.match(player, /if \(userSeeked \|\| \(userSeekAt > 0 && now - userSeekAt < 1500\)/);
		assert.match(player, /Internal seeks \(a fresh-link landing\) keep the still count/);
		assert.match(player, /let frozenCheck: \{ frames: number; clock: number; seek: number \} \| null = null;/);
		assert.match(player, /frozenCheck\.seek !== seekSerial/);
		assert.match(player, /v\.paused \|\| v\.seeking \|\| isVideoSeeking/);
		assert.match(player, /seekSerial\+\+;\s*frozenCheck = null;\s*const movedBy = whoMoved\(\);\s*if \(movedBy === 'you' \|\| movedBy === 'controller'\) \{\s*userSeekSerial\+\+;\s*userSeekAt = performance\.now\(\);\s*stillFor = readyStillFor = 0;/);
		assert.match(player, /if \(performance\.now\(\) - ownStepAt > 250\) readySteps = 0;/);
		assert.match(player, /ownStepAt = performance\.now\(\);\s*v\.currentTime \+= 0\.1;/);
		assert.match(player, /frameMarks = \[\];\s*frozenCheck = null;/);
		assert.match(player, /if \(performance\.now\(\) - lastSeekAt < 3000\) return;/);
		assert.match(player, /A stop that was open before the viewer jumped belonged to the old place\.\s*if \(stopOpen\) \{\s*stopOpen = null;\s*clearTimeout\(stopTimer\);/);
	});
	check('older NFL-Video replays pick the full game on a working ok.ru shard quickly', () => {
		const replays = read('src/lib/server/sources/replays.ts');
		const answer = read('src/lib/server/replayAnswer.ts');
		assert.match(replays, /export const replayStreamInfo = /);
		assert.match(replays, /const embeds = \(await Promise\.all\(Array\.from\(\{ length: 6 \}, \(\) => okEmbed\(ref\)\)\)\)/);
		assert.match(replays, /meta\?\.failoverHosts/);
		assert.match(replays, /const seconds = Number\(meta\?\.movie\?\.duration \?\? meta\?\.duration\)/);
		assert.match(replays, /media = await okText\(new URL\(variant, url\)\.href, headers, 900, stop\)/);
		assert.match(replays, /answer\.ok \? await answer\.text\(\) : ''/);
		assert.match(answer, /const known = replayStreamInfo\(url\);/);
		assert.match(answer, /if \(known\?\.verified\) \{[\s\S]*?minutes = knownSeconds;\s*verified = true;/);
		assert.match(answer, /const id = target\.searchParams\.get\('id'\) \|\| target\.searchParams\.get\('videoId'\) \|\| target\.searchParams\.get\('v'\) \|\| '';/);
		assert.match(answer, /\(id \? `#\$\{id\}` : ''\)/);
		assert.match(answer, /const usable = playable\.filter\(\(t\) => t\.verified\);/);
		assert.match(answer, /const choices = hasVerified \? usable : playable;/);
		assert.match(answer, /const archive = version\.kind === 'archive';\s*const what = !archive && t\.minutes !== null/);
		assert.match(answer, /const full = choices\.find\(\(t\) => versions\[t\.at\]\?\.kind === 'archive' \|\| t\.minutes === null/);
	});
	check('AniPM tries its mirrors together and reports a refusal only with the reason', () => {
		const anipm = read('src/lib/server/sources/anipm.ts');
		assert.match(anipm, /Promise\.any\(candidates\.map/);
		assert.match(anipm, /'https:\/\/lite\.anipm\.pk'/);
		assert.match(anipm, /'https:\/\/beta\.cno\.to'/);
		assert.match(anipm, /if \(first\.clientError\) return null;/);
		assert.match(anipm, /if \(refused\) noteRefusal\('AniPM', false, failures\.join\(' \| '\)\);/);
		assert.match(anipm, /else noteNoAnswer\('AniPM'\);/);
		assert.match(anipm, /answeredAgain\('AniPM'\)/);
	});
	check('word timer hears through one single-thread worker without cross-origin isolation', () => {
		const page = read('src/routes/word-timer/+page.svelte');
		const serverLoad = read('src/routes/word-timer/+page.server.ts');
		assert.match(page, /new Worker\(new URL\('\.\.\/\.\.\/lib\/captionWorker\.ts', import\.meta\.url\)/);
		assert.match(page, /function hearWith\(worker: Worker\): \(audio: Float32Array\)/);
		assert.match(page, /active\??\.terminate\(\)/);
		assert.match(page, /tell\(job, null, 0, 0, false, `failed: \$\{e\}`/);
		assert.match(page, /Release the whole WASM heap with the worker/);
		assert.ok(page.indexOf('active = await openSpeechWorker') > page.indexOf('while (!stop)'), 'each job gets its own worker, released afterwards');
		assert.doesNotMatch(page, /@huggingface\/transformers/);
		assert.doesNotMatch(page, /crossOriginIsolated|numThreads/);
		assert.doesNotMatch(serverLoad, /Cross-Origin-(?:Embedder|Opener)-Policy/);
	});
}

/* ---- G: own lists and watch lists deep dive ---- */
{
	check('list maker Enter and hint use the combined film+manga results', () => {
		const maker = read('src/lib/ListMaker.svelte');
		assert.match(maker, /const first = found\.find\(\(one\) => !inList\.has\(one\.key\)\)/);
		assert.match(maker, /boxFocused \? found\.find\(\(one\) => !inList\.has\(one\.key\)\) : undefined/);
		assert.doesNotMatch(maker, /const first = films\.find/);
	});
	check('taking back more than 90 shared lists chunks removals for the Worker', () => {
		const lists = read('src/lib/server/listsOnline.ts');
		assert.match(lists, /while \(remove\.length \|\| send\.length\)/);
		assert.match(lists, /const gone = remove\.splice\(0, 90\)/);
		assert.match(lists, /\.\.\.\(gone\.length \? \{ remove: gone \} : \{\}\)/);
		assert.match(read('src/lib/server/myLists.ts'), /Already in it: nothing to add, even when the list is full/);
	});
	check('list posters through /api/ survive computer-to-computer sync', () => {
		const lists = read('src/lib/server/myLists.ts');
		assert.match(lists, /t\.poster\.startsWith\('https:\/\/'\) \|\| t\.poster\.startsWith\('\/api\/'\)/);
	});
	check('list picker serialises toggles; Add to a list drops stale counts', () => {
		const picker = read('src/lib/ListPicker.svelte');
		assert.match(picker, /if \(pending\[row\.id\]\) return;/);
		assert.match(picker, /disabled=\{pending\[row\.id\]\}/);
		assert.match(read('src/lib/AddToList.svelte'), /const mine = \+\+askCount;/);
		assert.match(read('src/lib/AddToList.svelte'), /if \(mine === askCount && asked === key\)/);
		assert.match(read('src/routes/orders/+page.svelte'), /if \(!sending \|\| sharing\) return;/);
		assert.match(read('src/lib/SendList.svelte'), /if \(taking\) return;/);
		assert.match(read('scripts/dev/online/liststest.mjs'), /friends\/answer/);
		assert.match(read('src/routes/api/orders/+server.ts'), /typeof id !== 'string' \|\| !VALID_ID\.test\(id\)/);
	});
}

/* ---- J: self-watched line and free YouTube Movies discovery ---- */
{
	const { friendsSeenLine } = loadTs('src/lib/friendsSeen.ts');
	const seen = (done, going = []) => [...done.map((name) => ({ name })), ...going.map((name) => ({ name, watching: true }))];
	check('"watched this" line includes you when you have watched it, and keeps its old wording otherwise', () => {
		assert.equal(friendsSeenLine(false, []), '');
		assert.equal(friendsSeenLine(true, []), '');
		assert.equal(friendsSeenLine(false, seen(['Ann'])), 'Ann watched this');
		assert.equal(friendsSeenLine(true, seen(['Ann'])), 'You and Ann watched this');
		assert.equal(friendsSeenLine(true, seen(['Ann', 'Ben'])), 'You, Ann and Ben watched this');
		assert.equal(friendsSeenLine(true, seen(['Ann', 'Ben', 'Cara'])), 'You, Ann and 2 others watched this');
		assert.equal(friendsSeenLine(true, seen([], ['Ben'])), 'You watched this · Ben is watching this');
		assert.equal(friendsSeenLine(true, seen(['Ann'], ['Ben'])), 'You and Ann watched this · Ben is watching this');
		assert.equal(friendsSeenLine(true, seen([], ['Ben', 'Cara'])), 'You watched this · Ben and Cara are watching this');
		assert.equal(friendsSeenLine(false, seen(['Ann'], ['Ben'])), 'Ann watched this · Ben is watching this');
		const component = read('src/lib/FriendsSeen.svelte');
		assert.match(component, /import \{ friendsSeenLine \} from '\$lib\/friendsSeen'/);
		assert.match(component, /watched\?: boolean/);
		assert.match(component, /const line = \$derived\(friendsSeenLine\(watched, friends\)\)/);
		const titleServer = read('src/routes/title/[source]/[id]/+page.server.ts');
		const titlePage = read('src/routes/title/[source]/[id]/+page.svelte');
		assert.match(titleServer, /ownedStatus: ownList \? null : \(own\?\.status \?\? null\)/);
		assert.match(titlePage, /import \{ isWatched, statusesToAdd, statusLabel \} from '\$lib\/constants'/);
		assert.match(titlePage, /let ownedStatus = \$state\(untrack\(\(\) => data\.ownedStatus\)\)/);
		assert.match(titlePage, /watched=\{isWatched\(data\.ownList \? listStatus : ownedStatus\)\}/);
		assert.match(read('src/routes/entry/[id]/+page.svelte'), /watched=\{isWatched\(entry\.status\)\}/);
		assert.match(read('src/routes/tv/title/[source]/[id]/+page.svelte'), /watched=\{isWatched\(data\.entry\?\.status\)\}/);
	});
	const game = loadTs('src/lib/youtubeMovieMatch.ts');
	const searchAnswer = { contents: [{ movieRenderer: {
		videoId: 'O9244J9yluw',
		title: { runs: [{ text: 'Scott Pilgrim vs. The World' }] },
		longBylineText: { runs: [{ text: 'YouTube Movies & TV' }] },
		topMetadataItems: [{ simpleText: 'Action & adventure • 2010' }],
		badges: [{ metadataBadgeRenderer: { label: 'Free with ads' } }]
	} }, { movieRenderer: {
		videoId: 'zQCJQuingr8',
		title: { runs: [{ text: 'Wicked' }] },
		longBylineText: { runs: [{ text: 'YouTube Movies & TV' }] },
		topMetadataItems: [{ simpleText: 'Drama • 2025' }],
		badges: [{ metadataBadgeRenderer: { label: 'PG' } }],
		offerButtons: [{ buttonRenderer: { text: { runs: [{ text: 'Buy or rent' }] } } }]
	} }] };
	const playerData = (over = {}) => ({
		videoDetails: { videoId: 'O9244J9yluw', channelId: 'UCuVPpxrm2VAgpH3Ktln4HXg', title: 'Scott Pilgrim vs. The World', lengthSeconds: '6727', isLiveContent: false, ...over.videoDetails },
		playabilityStatus: { status: 'OK', playableInEmbed: true, reason: 'a }; b', ...over.playabilityStatus },
		microformat: { playerMicroformatRenderer: { category: 'Movies', ...over.microformat } },
		...(over.streamingData ? { streamingData: over.streamingData } : {})
	});
	const cards = game.parseYouTubeMovieCards(searchAnswer);
	check('YouTube Movies matcher accepts only an official free upload of the exact film and runtime', () => {
		assert.equal(cards.length, 2);
		assert.deepEqual(cards[0], { videoId: 'O9244J9yluw', title: 'Scott Pilgrim vs. The World', byline: 'YouTube Movies & TV', free: true, year: 2010 });
		assert.equal(cards[1].free, false);
		const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify(playerData())};</script>`;
		const player = game.parseYouTubePlayer(html);
		assert.equal(player.channelId, game.YOUTUBE_MOVIES_CHANNEL_ID);
		assert.equal(player.status, 'OK');
		assert.equal(player.embeddable, true);
		assert.equal(player.seconds, 6727);
		const target = { names: ['Scott Pilgrim vs. the World'], year: 2010, runtimeMinutes: 112 };
		const match = game.matchYouTubeMovie(cards[0], player, target);
		assert.equal(match.videoId, 'O9244J9yluw');
		assert.equal(match.channel, 'YouTube Movies & TV');
		assert.equal(match.type, 'movie');
		assert.equal(game.matchYouTubeMovie(cards[1], player, target), null, 'paid card');
		assert.equal(game.matchYouTubeMovie(cards[0], player, { ...target, year: 2011 }), null, 'wrong year');
		assert.equal(game.matchYouTubeMovie(cards[0], player, { ...target, names: ['Another Film'] }), null, 'wrong title');
		assert.equal(game.matchYouTubeMovie(cards[0], player, { ...target, runtimeMinutes: 95 }), null, 'wrong runtime');
		assert.equal(game.matchYouTubeMovie(cards[0], { ...player, channelId: 'UCfake' }, target), null, 'unofficial channel');
		assert.equal(game.matchYouTubeMovie(cards[0], game.parseYouTubePlayer(`<script id="yt-initial-player-response">${JSON.stringify(playerData({ playabilityStatus: { status: 'UNPLAYABLE' } }))}</script>`), target), null, 'paid/unplayable');
		assert.equal(game.matchYouTubeMovie(cards[0], { ...player, embeddable: false }, target), null, 'not embeddable');
		assert.equal(game.matchYouTubeMovie(cards[0], { ...player, live: true }, target), null, 'live');
		assert.equal(game.matchYouTubeMovie(cards[0], { ...player, category: 'Music' }, target), null, 'not a movie');
	});
	check('official movies and availability fall back to dynamic YouTube Movies verification and cache it', () => {
		const official = read('src/lib/server/sources/official.ts');
		const availability = read('src/lib/server/availability.ts');
		const movies = read('src/lib/server/sources/youtubeMovies.ts');
		assert.match(official, /import \{ youtubeMoviesSoon \} from '\.\/youtubeMovies'/);
		assert.match(official, /if \(!usable\.some\(w => cachedListing\(w\.videoId\) !== 'unavailable'\)\) \{[\s\S]*?youtubeMoviesSoon\(title, year, tmdbId\)/);
		assert.match(official, /fresh\.filter\(\(w\) => !w\.drm\)/);
		assert.match(availability, /import \{ youtubeMoviesSoon \} from '\.\/sources\/youtubeMovies'/);
		assert.match(availability, /const found = \(await youtubeMoviesSoon\(title, year, what\.id\)\)\.filter\(w => cachedListing\(w\.videoId\) !== 'unavailable'\)/);
		assert.match(availability, /if \(found\.some\(w => !w\.drm\)\) publisher\.tmdb = `movie:\$\{what\.id\}`/);
		assert.match(availability, /else if \(found\.some\(w => w\.drm\)\) \{[\s\S]*?publisher\.externalOnly = true/);
		assert.match(movies, /export async function youtubeMoviesSoon/);
		assert.match(movies, /ms = 3000/);
		assert.match(movies, /const cacheKey = \(id: number\) => `yt-movie-v2\|\$\{id\}`/);
		assert.match(movies, /const TTL = 6 \* 60 \* 60_000/);
		assert.match(movies, /export function cachedYouTubeMovies\(tmdbId: number\)/);
		assert.match(movies, /noteNoAnswer\('YouTube'\)/);
		assert.match(movies, /parseYouTubeMovieCards/);
		assert.match(movies, /parseYouTubePlayer/);
		assert.match(movies, /matchYouTubeMovie/);
		assert.match(movies, /const queries = \[\.\.\.new Set\(\[\(film\.title \|\| title\)\.trim\(\), title\.trim\(\)\]\.filter\(Boolean\)\)\]\.slice\(0, 2\)/);
	});
	check('DRM-protected YouTube Movies are external-only, with their own captions', () => {
		const withDrm = game.parseYouTubePlayer(`<script id="yt-initial-player-response">${JSON.stringify(playerData({ streamingData: { licenseInfos: [{ licenseType: 'DRM' }] } }))}</script>`);
		assert.equal(withDrm.drm, true);
		const drmFormat = game.parseYouTubePlayer(`<script>var ytInitialPlayerResponse = ${JSON.stringify(playerData({ streamingData: { adaptiveFormats: [{ drmFamilies: ['WIDEVINE'], drmTrackType: 'VIDEO' }] } }))};</script>`);
		assert.equal(drmFormat.drm, true);
		assert.equal(game.parseYouTubePlayer(`<script>var ytInitialPlayerResponse = ${JSON.stringify(playerData({ streamingData: { formats: [{ qualityLabel: '1080p' }] } }))};</script>`).drm, false);
		const target = { names: ['Scott Pilgrim vs. the World'], year: 2010, runtimeMinutes: 112 };
		const drmMatch = game.matchYouTubeMovie(cards[0], withDrm, target);
		assert.equal(drmMatch.drm, true);
		assert.deepEqual(drmMatch.uploadTitle, 'Scott Pilgrim vs. The World');
		const check = loadTs('src/lib/watchCheck.ts');
		assert.equal(check.watchableSource({ name: 'YouTube', state: 'listed', externalOnly: true }), false);
		assert.equal(check.watchableSource({ name: 'YouTube', state: 'listed' }), true);
		assert.match(read('src/lib/SourceChecks.svelte'), /if \(source\.externalOnly\) return "Free on YouTube, but it can't play inside Catalog\. Open it on YouTube\."/);
		const openRoute = read('src/routes/api/sources/open/+server.ts');
		assert.match(openRoute, /cachedYouTubeMovies\(numeric\) \?\? \(await youtubeMovies\(/);
		assert.match(openRoute, /https:\/\/www\.youtube\.com\/watch\?v=\$\{encodeURIComponent\(video\)\}/);
		const transcript = read('src/lib/server/youtubeTranscript.ts');
		assert.match(transcript, /\/youtubei\/v1\/player\?prettyPrint=false/);
		assert.match(transcript, /clientName: 'ANDROID'/);
		assert.match(transcript, /track\.kind !== 'forced'/);
		assert.match(transcript, /export function parseTimedText/);
		const { withoutCodes } = loadTs('src/lib/subtitleFormats.ts');
		const { parseTimedText } = loadTs('src/lib/server/youtubeTranscript.ts', { '$lib/subtitleFormats': { withoutCodes } });
		assert.deepEqual(parseTimedText('<timedtext format="3"><body><p t="1200" d="2000">Hello <s>world</s></p><p t="2500" d="1000">Second &amp; line</p></body></timedtext>'), [
			{ start: 1.2, end: 2.5, text: 'Hello world' },
			{ start: 2.5, end: 3.5, text: 'Second & line' }
		]);
		assert.deepEqual(parseTimedText('<transcript><text start="1" dur="2">Old &amp; gold</text><text start="2.5" dur="1">Next</text></transcript>'), [
			{ start: 1, end: 2.5, text: 'Old & gold' },
			{ start: 2.5, end: 3.5, text: 'Next' }
		]);
		assert.deepEqual(parseTimedText(JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hi ' }, { utf8: 'there' }] }] })), [{ start: 1, end: 3, text: 'Hi there' }]);
		assert.deepEqual(parseTimedText('<timedtext><p t="-1" d="2">bad</p></timedtext>'), []);
		const youtube = read('src/lib/server/youtube.ts');
		assert.match(youtube, /const direct = await youtubeTranscriptTracks\(id\)\.catch\(\(\) => null\);/);
		assert.ok(youtube.indexOf('youtubeTranscriptTracks(id)') < youtube.indexOf("type:'youtube-capture'"), 'direct captions are tried before the hidden player');
		const subs = read('src/routes/api/watch/subtitles/+server.ts');
		assert.match(subs, /const movies = cachedYouTubeMovies\(selectedId\) \?\? \(await youtubeMoviesSoon\(title, year, selectedId, 2200\)\);/);
		assert.match(subs, /url: `youtube-caption:\$\{match\.videoId\}:\$\{track\.lang\}`/);
		assert.match(subs, /fileName: `\$\{language\} \(auto-generated\)`/);
		assert.match(read('src/routes/api/watch/subtitle-content/+server.ts'), /if \(subUrl\.startsWith\('youtube-caption:'\)\)/);
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /const subtitlesTmdb = lastResolveArgs\?\.tmdb \|\| \(resolvedTmdbId \? String\(resolvedTmdbId\) : ''\);/);
		assert.match(player, /if \(subtitlesTmdb\) params\.set\('tmdb', subtitlesTmdb\);/);
	});
}

/* ---- K: native speech captions, sports captions, whole-collection Archive replays ---- */
{
	const cues = loadTs('src/lib/autoCaptionCues.ts');
	check('recognizer tokens rebuild words and readable cues (no 0.00 first word, no doubled seam word)', () => {
		const words = cues.wordsFromTokens(
			[' K', 'n', 'ives', ' C', 'h', 'ow', '.', ' S', 'h', "e'", 's'],
			[1, 1.08, 1.16, 2, 2.08, 2.16, 2.3, 2.6, 2.7, 2.8, 2.9],
			[0.08, 0.08, 0.08, 0.08, 0.08, 0.08, 0.2, 0.1, 0.1, 0.1, 0.1],
			10
		);
		assert.deepEqual(words.map((w) => w.text), ['Knives', 'Chow.', "She's"]);
		assert.equal(words[0].start, 11);
		assert.equal(words[1].end, 12.5);
		assert.deepEqual(cues.dropBoundaryRepeats(
			[{ text: 'Chow.', start: 80.1, end: 80.5 }, { text: 'Knives', start: 80.88, end: 81.05 }],
			[{ text: 'Knives', start: 81.02, end: 81.2 }, { text: 'is', start: 81.3, end: 81.5 }]
		).map((w) => w.text), ['is']);
		const made = cues.cuesFromWords([
			{ text: 'Not', start: 1, end: 1.2 }, { text: 'so', start: 1.21, end: 1.4 }, { text: 'long', start: 1.41, end: 1.8 }, { text: 'ago.', start: 1.81, end: 2.2 },
			{ text: 'we', start: 2.5, end: 2.7 }, { text: 'ride', start: 2.71, end: 2.9 }, { text: 'the', start: 2.95, end: 3.1 }, { text: 'bus', start: 5, end: 5.2 }
		], 10);
		assert.equal(made[0].start, 1);
		assert.match(made[0].text, /^Not so long ago\.$/);
		assert.equal(made[1].start, 2.5);
		assert.ok(made.length >= 3 && made[2].text.startsWith('bus'), 'a pause starts a new cue');
		assert.ok(made.every((cue) => cue.text.split('\n').every((line) => line.length <= 44) && cue.text.split('\n').length <= 2));
		const lines = cues.wrapCaption('We ride the bus together and we have meaningful conversations every day').split('\n');
		assert.equal(lines.length, 2);
		assert.ok(lines.every((line) => line.length <= 42) && Math.abs(lines[0].length - lines[1].length) <= 6);
		// Whisper's stranded first word ("0.00: Not" before speech at 19.66 s) is anchored to its next word.
		const drift = cues.wordsFromChunks([{ text: 'Not', timestamp: [0, 0.2] }, { text: 'so', timestamp: [19.66, 19.9] }], 0);
		assert.ok(drift[0].start > 19.2 && drift[0].start < 19.66);
		const silent = cues.trimLeadingSilence(Float32Array.from([...new Float32Array(16000), ...new Float32Array(8000).fill(0.2)]), 16000);
		assert.ok(silent.skipped >= 0.95 && silent.skipped <= 1.05);
	});
	check('native Parakeet recognizer runs in a low-priority child process, with a browser fallback', () => {
		const pkg = JSON.parse(read('package.json'));
		assert.equal(pkg.dependencies['sherpa-onnx-node'], '2.0.4');
		assert.ok(pkg.build.asarUnpack.includes('node_modules/sherpa-onnx-node/**'));
		const worker = read('electron/asr-worker.cjs');
		assert.match(worker, /PRIORITY_BELOW_NORMAL/);
		assert.match(worker, /modelType: 'nemo_transducer'/);
		assert.match(worker, /greedy_search/);
		assert.match(worker, /encoder\.int8\.onnx/);
		const asr = read('src/lib/server/asr.ts');
		assert.match(asr, /sherpa-onnx-nemo-parakeet-tdt-0\.6b-v3-int8/);
		assert.match(asr, /removeOldModel\(\)/);
		assert.match(asr, /parakeet-06b-v2/);
		assert.match(asr, /serialization: 'advanced'/);
		assert.match(asr, /export function prepareAsr/);
		assert.match(asr, /export async function transcribeAsr/);
		const page = read('src/routes/caption-maker/+page.svelte');
		assert.match(page, /wordsFromTokens\(answer\.tokens/);
		assert.match(page, /dropBoundaryRepeats\(words, heard\)/);
		assert.match(page, /ownStretch\(heard, at, Math\.min\(step, duration - at\)\)/);
		assert.match(page, /getFallbackWorker/);
		assert.match(page, /\/api\/watch\/auto-captions\/chunk\?/);
		assert.match(page, /const STEP = 27;/);
		const route = read('src/routes/api/watch/auto-captions/chunk/+server.ts');
		assert.match(route, /transcribeAsr\(samples\)/);
		assert.match(route, /currentAutoCaptionJob\(key, generation\)/);
		assert.match(read('src/routes/api/watch/auto-captions/+server.ts'), /prepareAsr\(\);\s*return json\(asrState\(\)\)/);
		const main = read('electron/main.cjs');
		assert.match(main, /function runQuietly\(win\)/);
		assert.match(main, /os\.setPriority\(pid, os\.constants\.priority\.PRIORITY_BELOW_NORMAL\)/);
		assert.match(main, /CATALOG_APP_ROOT: path\.join\(__dirname, '\.\.'\)/);
		assert.match(read('src/lib/server/sources/youtubeMovies.ts'), /export async function youtubeMoviesSoon/);
	});
	check('caption speed: stretches are heard several at once on the one recognizer, sound decoded in batches, with a time left and when captions turn on', () => {
		const worker = read('electron/asr-worker.cjs');
		assert.match(worker, /MAX_WORKING/);
		assert.ok(!/let queue = Promise\.resolve\(\)/.test(worker), 'the worker no longer serialises decodes');
		const asr = read('src/lib/server/asr.ts');
		assert.match(asr, /export function asrThreads/);
		assert.match(asr, /export function asrConcurrency/);
		assert.match(asr, /takeBatchSlot/);
		assert.match(asr, /concurrency: asrConcurrency\(\)/);
		assert.match(asr, /priority === 'live' \? 30_000 : 120_000/);
		const page = read('src/routes/caption-maker/+page.svelte');
		assert.match(page, /modelConcurrency/);
		assert.match(page, /prepareBatch/);
		assert.match(page, /const batchSize = Math\.max\(1, concurrency \* 2\);/);
		assert.match(page, /heardByIndex/);
		assert.match(page, /for \(let index = 0; index < total; index\+\+\)/);
		assert.ok(!/let nextStart = 0;/.test(page), 'stretches are no longer heard one at a time');
		const store = read('src/lib/server/autoCaptions.ts');
		assert.match(store, /etaSeconds/);
		assert.match(store, /function etaOf/);
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /function autoCaptionStatus/);
		assert.match(player, /captions turn on by themselves around/);
		assert.match(player, /Captions are made on this computer from the audio/);
		assert.match(player, /class="popup-item caption-status"/);
		assert.match(player, /\.popup-item\.caption-status/);
		// The sound track is the player's own selected rendition when it has one.
		assert.match(read('src/lib/soundTrack.ts'), /if \(rendition && \/\^/);
		assert.match(read('src/lib/soundTrack.ts'), /const direct = await readSoundTrack\(rendition, signal\)/);
		assert.match(player, /function captionRendition\(\)/);
		assert.match(player, /rendition: captionRendition\(\)/);
	});
	check('sports captions: HLS replays are made in full, live channels and MP4 replays while playing', () => {
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /return !videoFromShare\(id\) && \(isPlaylist\(streamUrl\) \|\| isDashStream\(streamUrl\)\);/);
		assert.match(player, /if \(replayMode\) return `replay:\$\{startParams\.get\('replay'\) \?\? ''\}:\$\{replayVersion\}`;/);
		assert.match(player, /function canLiveCaptions\(\): boolean/);
		assert.match(player, /return offersLiveCaptions\(\{/);
		const liveLib = read('src/lib/live.ts');
		assert.match(liveLib, /export function offersLiveCaptions\(/);
		assert.match(liveLib, /if \(input\.live\) return true;/);
		assert.match(player, /if \(liveAutoOn\) return;/);
		assert.match(player, /back to the channel's own captions/i);
		assert.match(player, /function chooseChannelLiveCaptions\(\)/);
		assert.match(player, /\{#if liveMode && liveCaptions\}/);
		assert.match(player, /Captions from the channel/);
		assert.match(player, /async function startLiveCaptions\(\)/);
		assert.match(player, /createScriptProcessor\(4096, 1, 1\)/);
		assert.match(player, /\/api\/watch\/auto-captions\/live/);
		assert.match(player, /Auto-generate subtitles/);
		assert.match(player, /Auto-generated subtitles/);
		assert.match(player, /Auto-generate \{profileSubtitle\} subtitles/);
		const captionsServer = read('src/lib/server/autoCaptions.ts');
		assert.match(captionsServer, /Auto-generated \$\{title\} subtitles/);
		assert.match(captionsServer, /languageByCode\(code\)\?\.name/);
		assert.match(player, /Auto-generated subtitles couldn't start\./);
		assert.match(player, /if \(liveAutoOn \|\| liveAutoState !== 'off'\) stopLiveCaptions\(\);/);
		const liveRoute = read('src/routes/api/watch/auto-captions/live/+server.ts');
		assert.match(liveRoute, /transcribeAsr\(samples, 16000, 'live'\)/);
		assert.doesNotMatch(liveRoute, /onThisComputer/, 'live auto-generated subtitles accept phone and TV clients');
		assert.match(liveRoute, /MAX_LIVE_BYTES/);
		// Live HLS channels are heard from the stream ahead of the picture; the playing sound stays the fallback.
		assert.match(player, /function startLiveAhead/);
		assert.match(player, /function startLiveTap/);
		assert.match(player, /readSoundTrack\(livePlaylistAddress\(\)/);
		assert.match(player, /function liveFragmentFor/);
		assert.match(player, /addAheadLiveCues\(cues, frag\.start\)/);
		assert.match(player, /if \(liveMode && !livePluto && liveNow\.id > 0 && streamUrl === livePlaylistAddress\(\)\) startLiveAhead\(gen\);/);
		assert.match(player, /const LIVE_LISTEN_SECONDS = 4;/);
	});
	check('captions follow the profile language: multilingual recognizer, translation routes, language-tagged files', () => {
		const c = loadTs('src/lib/captionLanguages.ts');
		assert.ok(c.PARAKEET_LANGUAGES.has('en') && c.PARAKEET_LANGUAGES.has('es') && c.PARAKEET_LANGUAGES.has('fr') && c.PARAKEET_LANGUAGES.has('ru'));
		assert.ok(!c.PARAKEET_LANGUAGES.has('ja') && !c.PARAKEET_LANGUAGES.has('hi'), 'languages Parakeet does not hear use the browser Whisper');
		assert.deepEqual(c.translationStages('es', 'es'), []);
		assert.equal(c.translationStages('en', 'es')[0].model.model, 'Xenova/opus-mt-en-es');
		assert.equal(c.translationStages('es', 'en')[0].model.model, 'Xenova/opus-mt-es-en');
		assert.deepEqual(c.translationStages('es', 'fr').map((s) => `${s.from}>${s.to}`), ['es>en', 'en>fr']);
		assert.equal(c.translationStages('en', 'ko'), null, 'no reliable Korean model: an error is shown rather than wrong captions');
		assert.equal(c.translationStages('en', 'pt')[0].model.prefix, '>>pt<< ');
		const languages = loadTs('src/lib/i18n/languages.ts');
		const sample = '1\n00:00:01,000 --> 00:00:02,000\nHello\n';
		const auto = loadTs('src/lib/server/autoCaptions.ts', {
			'node:crypto': { createHash, randomUUID },
			'./db/queries': { savedSubtitle: () => sample, saveSubtitle: () => {} },
			'$lib/i18n/languages': { languageByCode: languages.languageByCode, languageCodeOf: languages.languageCodeOf }
		});
		const spanish = auto.autoCaptionOption('fid:1', 'Spanish', 'es');
		assert.deepEqual([spanish.lang, spanish.language, spanish.fileName], ['es', 'Spanish', 'Auto-generated Spanish subtitles']);
		const english = auto.autoCaptionOption('fid:1', 'en', 'en');
		assert.deepEqual([english.lang, english.language, english.fileName], ['en', 'English', 'Auto-generated English subtitles']);
		assert.notEqual(spanish.url, english.url, 'generated captions are kept apart by language');
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /function captionTargetCode\(\)/);
		assert.match(player, /function captionSourceCode\(\)/);
		assert.match(player, /params\.set\('captionLanguage', captionTargetCode\(\)\)/);
	});
	check('live channel errors are ordinary answers (no problem report), and a dead channel moves on quickly', () => {
		const route = read('src/routes/api/live/playlist/+server.ts');
		assert.ok(!/error\(videoRefusalStatus/.test(route), 'the playlist route returns a 502 response instead of throwing');
		assert.match(route, /return refused\(answer\.text, videoRefusalStatus\(answer\.status\)\)/);
		assert.ok(!/from '@sveltejs\/kit'/.test(route), 'no SvelteKit error thrown from the playlist route');
		const playlist = read('src/lib/server/livePlaylist.ts');
		assert.match(playlist, /const LIVE_ANSWER_MS = 7000;/);
		assert.match(playlist, /const LIVE_FAILOVER_MS = 14_000;/);
		assert.match(playlist, /AbortSignal\.timeout\(Math\.max\(300, ms\)\)/);
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /Date\.now\(\) - manifestSeenAt > 6000/);
		assert.match(player, /Date\.now\(\) - started > 22_000/);
	});
	check('live TV channels and games go into Continue Watching, reopen live, and come off safely', () => {
		const queries = read('src/lib/server/db/queries.ts');
		assert.match(queries, /function liveContinueItems/);
		assert.match(queries, /recentLiveContinue\(\)/);
		assert.match(queries, /type: 'live'/);
		assert.match(queries, /export function noteLiveWatched\(channel: number, name: string, game\?: LiveContinueGame \| null\)/);
		assert.match(queries, /saveLive\('live', key, cleanGame\?\.title \|\| cleanName/);
		assert.match(queries, /export function forgetLiveContinue/);
		assert.match(queries, /export function liveContinueGame/);
		assert.match(queries, /new URLSearchParams\(\{ live: String\(one\.channel\.id\), name: one\.channel\.name \}\)/);
		assert.match(queries, /liveKey: one\.key/);
		const watched = read('src/routes/api/live/watched/+server.ts');
		assert.match(watched, /noteLiveWatched\(channel\.id, channel\.name, game\)/);
		assert.match(read('src/routes/api/live/game/+server.ts'), /liveContinueGame\(id\)/);
		assert.match(read('src/routes/api/watch/progress/+server.ts'), /forgetLiveContinue\(url\.searchParams\.get\('live'\)\?\.trim\(\) \|\| title\)/);
		const player = read('src/lib/WatchPlayer.svelte');
		assert.match(player, /function noteLiveWatching\(\)/);
		assert.match(player, /noteLiveWatching\(\);/);
		assert.match(player, /if \(game && liveNoted\) noteLiveWatching\(\);/);
		assert.match(read('src/lib/ContinueCard.svelte'), /if \(type === 'live'\) return 'Live TV';/);
		assert.match(read('src/lib/ContinueCard.svelte'), /class="live-badge"/);
		assert.match(read('src/lib/tv/tiles.ts'), /item\.type !== 'live'/);
		assert.match(read('src/lib/server/tvLinks.ts'), /item\.type === 'live'/);
		assert.match(read('src/routes/api/roku/rows/+server.ts'), /continueWatchingWithPosters\(\{ hideAnime, includeLive: false \}\)/);
		assert.match(queries, /continueWatchingList\(includeEvidence = false, options: \{ includeLive\?: boolean \} = \{\}\)/);
	});
	check('Internet Archive sports library spans its sports collections and searches, with multi-game tapes and HLS races', () => {
		const build = read('scripts/build-archive-sports.mjs');
		assert.match(build, /key: 'wrestling'/);
		assert.match(build, /label: 'Full event'/);
		assert.match(build, /async function probeHls/);
		assert.match(build, /#EXT-X-ENDLIST\|#EXT-X-PLAYLIST-TYPE:VOD/);
		assert.match(build, /function formulaInfo/);
		assert.match(build, /formulaKey/);
		assert.match(build, /collection:sportstelevision AND NOT collection:wrestlingtelevision/);
		assert.match(build, /collection:vhssports/);
		assert.match(build, /const OUTSIDE = /);
		assert.match(build, /const GROUP_ORDER = /);
		assert.match(build, /function pickMp4s/);
		assert.match(build, /function sameEvent/);
		assert.match(build, /archive:\$\{identifier\}:\$\{createHash\('sha1'\)\.update\(fileBase\(chosen\.name\)\.toLowerCase\(\)\)\.digest\('hex'\)\.slice\(0, 8\)\}/);
		const replaySource = read('src/lib/server/sources/replays.ts');
		assert.match(replaySource, /parts\.some\(\(part\) => !part \|\| part === '\.' \|\| part === '\.\.' \|\| part\.includes\('\\\\'\)\)\)/);
		assert.match(replaySource, /function localArchive\(\)/);
		assert.match(replaySource, /archiveSportsReplays\(\)\.find\(\(r\) => r\.id === id\)/);
		const rows = JSON.parse(read('data/archive-sports.json'));
		assert.ok(rows.length >= 6000, 'archive sports rows: ' + rows.length);
		for (const sport of ['baseball', 'football', 'basketball', 'hockey', 'soccer', 'tennis', 'golf', 'rugby', 'olympics', 'motorsport', 'fighting', 'cricket']) {
			const count = rows.filter((r) => r.sport === sport).length;
			assert.ok(count >= (sport === 'cricket' ? 5 : 10), `${sport} rows: ${count}`);
		}
		assert.ok(rows.some((r) => r.archive.files[0].label === 'Full event'));
		assert.ok(rows.some((r) => /\.m3u8$/i.test(r.archive.files[0].name) && /Grand Prix Race$/.test(r.title)));
		assert.ok(rows.some((r) => r.sport === 'soccer' && r.date === '2022-12-19'));
		assert.ok(rows.some((r) => r.league === 'AEW') && rows.some((r) => r.league === 'NJPW') && rows.some((r) => r.league === 'Stardom'));
		assert.ok(rows.some((r) => /^archive:[^:]+:[0-9a-f]{8}$/.test(r.id)), 'multi-game tapes give each game its own card');
		assert.ok(!rows.some((r) => /Madden|NCAA Football 1\d|NCAA Basketball 0\d|Tournament of Legends|2K11/i.test(r.title)), 'no video games');
		const replays = read('src/lib/server/sources/replays.ts');
		assert.match(replays, /const isPlaylist = \/\\\.m3u8\$\/i\.test\(version\.ref\);/);
		assert.match(replays, /\$\{isPlaylist \? '' : '&direct=1'\}/);
		assert.match(read('src/lib/ContinueCard.svelte'), /if \(!item\.needsRelease && item\.type !== 'replay' && item\.type !== 'live'\) timer = setTimeout/);
		const queries = read('src/lib/server/db/queries.ts');
		assert.match(queries, /w\.type IN \('movie', 'replay'\)/);
		assert.match(queries, /new URLSearchParams\(\{ replay: replay\.id, name: item\.title \}\)/);
	});
}

console.log(`all ${passed} audit fix checks passed`);
