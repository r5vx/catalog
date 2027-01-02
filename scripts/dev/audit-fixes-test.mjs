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
		assert.match(player, /Send feedback/);
		assert.doesNotMatch(player, /feedback-ctrl-btn/);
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
		assert.match(browse, /ttl: coversComplete \? PAGE_TTL : INCOMPLETE_COVER_TTL/, 'pages with missing covers are cached briefly instead of refetched');
		assert.match(browse, /DEMOGRAPHIC_NAMES/, 'MangaDex demographics use publicationDemographic[] instead of AniList');
		assert.match(browse, /publicationDemographic\[\]/);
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
	check('anime tags, friend links, quiet comment links, Home columns, notes caret room and replay filter fixes', () => {
		const details = read('src/lib/server/metadata/details.ts');
		const animeTags = read('src/lib/server/metadata/animeTags.ts');
		assert.match(details, /kind: 'genre' \| 'studio' \| 'director' \| 'franchise' \| 'tag'/);
		assert.match(details, /tags\{ name rank isGeneralSpoiler isMediaSpoiler \}/);
		assert.match(animeTags, /tags\.push\(\{ name, kind: 'tag' \}\)/);
		assert.match(details, /tagsVersion: 1/);
		assert.match(details, /descriptiveAnimeTags\(media\.tags/);
		const backfill = read('src/lib/server/backfill.ts');
		assert.match(backfill, /export async function fillAnimeTags/);
		assert.match(backfill, /animeTagsForTmdb/);
		assert.match(backfill, /t\.kind = 'tag'/);
		assert.match(backfill, /details\.tagsVersion !== 1/);
		assert.match(backfill, /startsWith\('movie:'\)/);
		const scores = read('src/routes/api/scores/+server.ts');
		assert.match(scores, /setTags\(entry\.id, details\.tags, entry\.source === 'tmdb'\)/);
		const entryPage = read('src/routes/entry/[id]/+page.server.ts');
		assert.match(entryPage, /setTags\(entry\.id, details\.tags, source === 'tmdb'\)/);
		const tagFilter = read('src/lib/TagFilter.svelte');
		assert.match(tagFilter, /tag: 'Tags'/);
		assert.match(tagFilter, /\['genre', 'tag', 'studio', 'director', 'franchise', 'other'\]/);
		const feed = read('src/lib/FriendsFeed.svelte');
		assert.match(feed, /<a class="who" href=\{`\/friends\/\$\{item\.friend\.id\}`\}>/);
		const online = read('src/lib/OnlineFriends.svelte');
		assert.match(online, /<div class="nobody">\s*<p>\{t\('Nobody yet\.'\)\}<\/p>\s*<\/div>/);
		assert.doesNotMatch(online, /class="nobody"[\s\S]*?<button[^>]*>\{t\('Add a friend'\)\}<\/button>/);
		const comments = read('src/lib/CommentsSection.svelte');
		const siteCss = comments.match(/\.cs-site-btn \{([^}]*)\}/)?.[1] ?? '';
		assert.match(siteCss, /border:\s*0;/);
		assert.match(siteCss, /background:\s*none;/);
		assert.doesNotMatch(siteCss, /999px|border:\s*1px/);
		assert.match(siteCss, /color: var\(--ink-faint\)/);
		const home = read('src/routes/new/+page.svelte');
		assert.match(home, /<div class="home-library">/);
		assert.match(home, /\.home-library \{[\s\S]*?flex-direction: column;/);
		assert.doesNotMatch(home, /\.home-library > \.block:only-child/, 'Home rows stack full width instead of a centred lone row');
		const notes = read('src/lib/NoteEditor.svelte');
		assert.match(notes, /root\.classList\.add\('note-editing'\)/);
		assert.match(notes, /scroll-padding-top: calc\(var\(--titlebar-h, 0px\) \+ 96px\)/);
		assert.match(notes, /overflow-anchor: none/);
		const live = read('src/routes/live/+page.svelte');
		assert.match(live, /let replaySport = \$state<Sport \| 'all'>\('all'\)/);
		assert.match(live, /function pickReplaySport\(next: Sport \| 'all'\)/);
		assert.match(live, /sport: replaySport/);
		assert.match(live, /sport = toggle && next !== 'all' && sport === next \? 'all' : next;/);
		const player = read('src/lib/WatchPlayer.svelte');
		assert.doesNotMatch(player, /feedback-ctrl-btn/);
		assert.match(player, /<button class="popup-item" onclick=\{openFeedback\}>/);
		assert.match(player, /function openFeedback\(\) \{\s*showSettings = showCaptions = showFilePicker = false;/);
		const settings = player.slice(player.indexOf('class="popup popup-settings"'), player.indexOf('<!-- captions popup -->'));
		assert.ok(settings.lastIndexOf('popup-label">Stream info') > settings.lastIndexOf('Send feedback'), 'Stream info and File sit at the very bottom of player Settings');
		assert.doesNotMatch(settings, /popup-label">File/, 'File shares the Stream info category');
		assert.match(settings, /popup-label">Stream info[\s\S]*copy-debug-btn[\s\S]*shownDebugInfo[\s\S]*activeFile/, 'both Stream info and File share one heading');
		const picker = read('src/lib/EpisodePicker.svelte');
		assert.doesNotMatch(picker, /\$bindable\(false\)/, 'title-page episodes are always shown');
		assert.doesNotMatch(picker, /Show episodes/, 'no collapse toggle on title pages');
		assert.ok(!player.includes('episodesHiddenFor'), 'player episodes sidebar no longer remembers collapsed shows');
		assert.match(player, /let sidebarOpen = \$state\(false\)/, 'player episodes sidebar starts hidden');
		assert.match(player, /sidebarOpen = false;/, 'gone on every new Watch open');
		const taxonomy = read('src/lib/browseTaxonomy.ts');
		assert.match(taxonomy, /'Isekai'/, 'Anime Browse has Isekai among its tags');
		const browsePage = read('src/routes/browse/+page.svelte');
		assert.match(browsePage, /visibleTags as t/);
		assert.match(browsePage, /type="range"/);
		assert.match(browsePage, /setHideMode/);
		const rangeInput = browsePage.match(/<input[^>]*type="range"[^>]*>/)?.[0] ?? '';
		assert.doesNotMatch(rangeInput, /\btitle=/, 'no long native tooltip over the library slider');
		assert.match(browsePage, /class="category-toggle"/, 'Everything filter can hide each category');
		assert.match(browsePage, /toggleBrowseCategory/);
		const filter = read('src/lib/BrowseFilter.svelte');
		assert.match(filter, /browse-filter-scroll/);
		const tagsBoxCss = browsePage.match(/\.tags-box \{([^}]*)\}/)?.[1] ?? '';
		assert.doesNotMatch(tagsBoxCss, /overflow-y:\s*auto/, 'the tags no longer have a second scrollbar inside the filter panel');
		assert.doesNotMatch(tagsBoxCss, /max-height/, 'the tags wrap naturally in the panel');
		assert.match(browsePage, /navigationPending/, 'filter changes show a loading state at once');
		const guide = read('src/lib/TmdbGuide.svelte');
		assert.match(guide, /tmdb-key-1-focus\.png/, 'TMDB guide shows focused, readable screenshots inline');
		assert.match(guide, /src: '\/guide\/tmdb-key-4\.png'/, 'step 4 shows the full screenshot with the example words to copy');
		assert.match(guide, /No real information needed/, 'the guide says no real information is needed');
		assert.match(read('src/routes/welcome/+page.svelte'), /no real information is needed/i, 'Welcome also says no real information is needed');
		assert.match(guide, /flex-direction: column/, 'TMDB guide steps stack one per row');
		const welcome = read('src/routes/welcome/+page.svelte');
		assert.match(welcome, /Get your free TMDB key/);
		assert.match(welcome, /https:\/\/www\.themoviedb\.org\/signup/);
		assert.match(welcome, /https:\/\/www\.themoviedb\.org\/settings\/api/);
		assert.match(welcome, /<TmdbGuide startOpen \/>/);
		const services = read('src/routes/settings/services/+page.svelte');
		assert.match(services, /<section class="wide-full">\s*<div class="head">\s*<h2>Movie and TV search<\/h2>/, 'the movie search section spans wide layout for the guide');
		assert.match(player, /resolutionChoices/);
		assert.match(player, /playableLevelIndices\(hls\.levels, canHevc\)/, 'HEVC levels are playable when the device decodes them');
		assert.match(player, /chooseStartLevel\(hls\.levels, playableLevels, preferredQuality, \{ standIn, canHevc \}\)/, 'a 4K Showbox stand-in can start on a 4K HEVC level that fits');
		assert.doesNotMatch(player, /networkIsWeak|weakNetwork/, 'auto-4K start is not gated on Chromium\'s unreliable downlink estimate');
		assert.match(player, /levelPickedByHand/, 'auto-started 4K lowers itself on slow stops unless picked by hand');
		assert.match(player, /guardHevcStart\(hls, best\)/, 'a 4K HEVC start that never plays falls back instead of loading forever');
		assert.match(player, /clearAudioLevel\(hls\.levels, h264, chooseStartLevel/, 'the HEVC fallback also picks clear AAC audio');
		assert.doesNotMatch(player, /cameraWarning && showControls/, 'the camera warning no longer flashes as a toast over the picture');
		assert.match(player, /menuLevels\(hls\.levels, playableLevels\)/);
		const hlsStart = read('src/lib/hlsStart.ts');
		assert.match(hlsStart, /prefer.*AAC|clearAudioLevel|isDolbyAudioLevel/);
		assert.match(player, /clearAudioLevel\(hls\.levels/);
		assert.match(player, /otherAudioLevel\(hls\.levels/);
		const seasons = read('src/lib/seasonEpisodes.ts');
		assert.match(seasons, /const theirs = wanted === 0/);
		assert.match(seasons, /: tmdb\.find\(\(t\) => t\.episode === e\.episode \+ offset\);/);
		assert.match(seasons, /t\.episode === e\.episode \+ offset && \(!e\.name \|\| t\.name === e\.name\)/);
		const main = read('electron/main.cjs');
		assert.match(main, /if \(finished \|\| checking \|\| status !== 200 \|\| candidates \|\| !win \|\| win\.isDestroyed\(\) \|\| win\.webContents\.isDestroyed\?\.\(\) \|\| win\.webContents\.getURL\(\) !== pageUrl\) return;/);
		const homePage = read('src/routes/new/+page.svelte');
		assert.match(homePage, /\.home-library \{\s*display: flex;\s*flex-direction: column;/, 'Home library rows stack in one full-width column');
		assert.doesNotMatch(homePage, /\.block:only-child/, 'no lone centred Home row rule');
		assert.doesNotMatch(homePage, /gap: 0 28px/, 'no side-by-side Home row gap');
		assert.match(read('src/lib/HomeNotifications.svelte'), /\.notif-head h2 \{[^}]*font-size: 1\.5rem;/, 'friends strip heading matches Home section headings');
		assert.match(main, /ORDINARY_KILL = new Set\(\[1, 15,/, 'external TerminateProcess/taskkill (code 1) is not reported as an app crash');
		assert.match(main, /let lastOrdinaryKill = 0/);
		assert.match(main, /const externalWave = code === 1/);
		assert.match(read('src/lib/server/heardSpeech.ts'), /problem\?\.code === 'ENOSPC'/, 'a full disk does not fail saving heard speech');
		const downloads = read('src/lib/server/episodeDownloads.ts');
		assert.match(downloads, /vidfast: 6, other: 4 \}/);
		assert.match(downloads, /copy\.startsWith\('vidfast:'\)\) return 'vidfast'/);
		assert.match(downloads, /job\.kind === 'other' \|\| job\.kind === 'vidfast'\) return 15 \* 60/);
		assert.match(downloads, /showbox: 2, vidfast: 6/, 'Showbox downloads one picture piece at a time plus sound');
		assert.match(downloads, /isShowboxSound/);
		assert.match(downloads, /pictureGoing/);
		assert.match(downloads, /soundGoing/);
		assert.match(downloads, /const keep = keepRoom\(\)/);
		assert.match(downloads, /if \(!keep\) \{/);
		assert.match(downloads, /beganPiece\(job, n\)/);
		const pieceDownload = read('src/lib/server/pieceDownload.ts');
		assert.match(pieceDownload, /MAX_CONNECTIONS = 20/, 'Showbox 4K pieces split over up to 20 range connections');
		assert.match(pieceDownload, /BYTES_PER_CONNECTION = 450_000/, 'every 9 MB+ Showbox piece uses the full 20 connections');
		assert.match(pieceDownload, /Math\.ceil\(likely \/ BYTES_PER_CONNECTION\)/);
		assert.match(read('src/lib/server/relayReadAhead.ts'), /PARTS_AT_ONCE = 20/);
	});
}

/* ---- anime descriptive tags: AniList matching for TMDB anime ---- */
try {
	const types = loadTs('src/lib/server/metadata/types.ts');
	const { descriptiveAnimeTags, bestAniListMatch, animeTagsForTmdb } = loadTs('src/lib/server/metadata/animeTags.ts', {
		'./types': types,
		'./anilistNodes': { askAniList: async () => null }
	});
	const picked = descriptiveAnimeTags(
		[
			{ name: 'Isekai', rank: 90 },
			{ name: 'Time Skip', rank: 70 },
			{ name: 'Spoiler Tag', rank: 99, isGeneralSpoiler: true },
			{ name: 'Media Spoiler', rank: 99, isMediaSpoiler: true },
			{ name: 'Vague', rank: 49 },
			{ name: 'isekai', rank: 80 },
			...Array.from({ length: 24 }, (_, i) => ({ name: `Tag ${i}`, rank: 60 + i }))
		],
		['Time Skip']
	);
	assert.equal(picked.length, 20);
	assert.equal(picked[0].name, 'Isekai');
	assert.equal(picked[0].kind, 'tag');
	assert.equal(picked[1].name, 'Tag 23');
	assert.equal(picked.filter((tag) => tag.name.toLowerCase() === 'isekai').length, 1, 'duplicates by case are kept once');
	assert.ok(!picked.some((tag) => /Time Skip|Spoiler|Vague/i.test(tag.name)), JSON.stringify(picked));

	const searchMedia = [
		{ title: { english: 'Suntory Minami Alps no Tennen Mizu' }, synonyms: ['Your Name.'], startDate: { year: 2016 }, format: 'SPECIAL', tags: [] },
		{ title: { english: 'Your Name.', romaji: 'Kimi no Na wa.' }, startDate: { year: 2016 }, format: 'MOVIE', tags: [{ name: 'Romance', rank: 90 }] },
		{ title: { english: 'Blue Exorcist Specials' }, startDate: { year: 2011 }, format: 'SPECIAL', tags: [] },
		{ title: { english: 'Blue Exorcist' }, startDate: { year: 2011 }, format: 'TV', tags: [{ name: 'Demons', rank: 80 }] },
		{ title: { romaji: 'Dandadan' }, startDate: { year: 2024 }, format: 'TV', tags: [{ name: 'Youkai', rank: 80 }] },
		{ title: { english: 'Bakemonogatari' }, synonyms: ['Monogatari'], startDate: { year: 2009 }, format: 'TV', tags: [{ name: 'Supernatural', rank: 80 }] }
	];
	assert.equal(bestAniListMatch(searchMedia, ['Your Name.', 'Kimi no Na wa.'], 2016, true)?.format, 'MOVIE');
	assert.equal(bestAniListMatch(searchMedia, ['Blue Exorcist'], 2011, false)?.format, 'TV');
	assert.equal(bestAniListMatch(searchMedia, ['DAN DA DAN'], 2024, false)?.format, 'TV');
	assert.equal(bestAniListMatch(searchMedia, ['Monogatari'], 2009, false)?.format, 'TV');
	assert.equal(bestAniListMatch(searchMedia, ['Your Name.'], 2026, true), null, 'years apart are not a match');
	assert.equal(bestAniListMatch([{ title: { english: 'Only A Series' }, startDate: { year: 2020 }, format: 'TV', tags: [] }], ['Only A Series'], 2020, true), null, 'a film is not matched to a series');
	assert.equal(bestAniListMatch([{ title: { english: 'Only A Film' }, startDate: { year: 2020 }, format: 'MOVIE', tags: [] }], ['Only A Film'], 2020, false), null, 'a series is not matched to a film');
	assert.equal(bestAniListMatch([{ title: { english: 'Frozen OVA' }, startDate: { year: 2018 }, format: 'OVA', tags: [] }], ['Frozen OVA'], 2019, true)?.format, 'OVA', 'a film can match an OVA');

	const loads = [];
	const mockAsk = async (_query, { search }) => {
		loads.push(search);
		if (search === 'Unavailable') return null;
		if (search === 'Local Name') return { Page: { media: [] } };
		return { Page: { media: searchMedia } };
	};
	const tagsModule = loadTs('src/lib/server/metadata/animeTags.ts', {
		'./types': types,
		'./anilistNodes': { askAniList: mockAsk }
	});
	const noAnswer = await tagsModule.animeTagsForTmdb(['Unavailable'], 2020, false);
	assert.equal(noAnswer, null);
	const found = await tagsModule.animeTagsForTmdb(['Local Name', 'Your Name.', 'Kimi no Na wa.'], 2016, true);
	assert.deepEqual(found, [{ name: 'Romance', kind: 'tag' }]);
	assert.deepEqual(loads, ['Unavailable', 'Local Name', 'Your Name.']);
	const noMatch = await tagsModule.animeTagsForTmdb(['Nothing Like It', 'Still Nothing'], 2020, false);
	assert.deepEqual(noMatch, []);
	passed++;
	console.log('ok   AniList descriptive tags: filters spoilers/vague ranks, matches TMDB names and years, prefers the right kind, and tells unavailable from no match');
} catch (error) {
	console.error('FAIL anime tags module:', error.stack || error.message);
	process.exitCode = 1;
}

/* ---- Vidfast download-ahead has its own connection pool; other relayed sources stay at four ---- */
try {
	const downloads = loadTs('src/lib/server/episodeDownloads.ts', {
		'node:crypto': await import('node:crypto'),
		'node:fs': await import('node:fs'),
		'node:path': await import('node:path'),
		'./db': { dataDir: join(root, 'tmp-not-used') },
		'./settings': { readSettings: () => ({}) },
		'./pieceDownload': { downloadPiece: () => {} },
		'./showboxDownloadRoom': { showboxAheadAllowed: async () => false },
		'./lineRoom': { beforeDownloads() {}, giveWay() {} }
	});
	assert.equal(downloads.downloadKindOf('vidfast:tv:123:1:1'), 'vidfast');
	assert.equal(downloads.downloadKindOf('vidfast:movie:123:0:0~v0'), 'vidfast');
	assert.equal(downloads.downloadKindOf('ride:tv:123:1:1'), 'other');
	assert.equal(downloads.downloadKindOf('showbox:tv:1:1:1'), 'showbox');
	assert.equal(downloads.downloadKindOf('debrid:1080p'), null);
	passed++;
	console.log('ok   Vidfast copies are classified as their own download kind, other relayed sources stay other');
} catch (error) {
	console.error('FAIL download kind classification:', error.stack || error.message);
	process.exitCode = 1;
}

/* ---- With less than the 5 GB disk reserve free nothing can be kept: download only asked-for pieces, once ---- */
try {
	const fs = await import('node:fs');
	const os = await import('node:os');
	const path = await import('node:path');
	const scratch = path.join(os.tmpdir(), `catalog-audit-nostore-${process.pid}`);
	fs.rmSync(scratch, { recursive: true, force: true });
	let calls = 0;
	const downloads = loadTs('src/lib/server/episodeDownloads.ts', {
		'node:crypto': await import('node:crypto'),
		'node:fs': { ...fs, statfsSync: () => ({ bavail: 100, bsize: 4096 }) },
		'node:path': await import('node:path'),
		'./db': { dataDir: scratch },
		'./settings': { readSettings: () => ({}) },
		'./pieceDownload': {
			downloadPiece: (url) => {
				calls++;
				const bytes = new Promise((resolve) => setTimeout(() => resolve(Buffer.alloc(2000, url.endsWith('1') ? 2 : 1)), 10));
				return { bytes, hurry() {}, stop() {}, share: () => 1 };
			}
		},
		'./showboxDownloadRoom': { showboxAheadAllowed: async () => false },
		'./lineRoom': { beforeDownloads() {}, giveWay() {} }
	});
	const copy = 'showbox:1~video_4k.h25';
	downloads.noteEpisode(copy, ['https://example.test/0', 'https://example.test/1'], {}, [{ seconds: 10, bytes: 12_000_000 }, { seconds: 10, bytes: 12_000_000 }]);
	downloads.watching(copy, 0);
	assert.equal(calls, 0, 'pump downloads nothing ahead when the disk reserve leaves no room to keep it');
	const first = await downloads.wantedPiece(copy, 0, 0);
	assert.equal(first?.length, 2000);
	assert.equal(calls, 1);
	await new Promise((r) => setTimeout(r, 30));
	assert.equal(calls, 1, 'a completed piece that could not be kept is not downloaded again by the pump');
	const second = await downloads.pieceInTurn(copy, 1);
	assert.equal(second?.length, 2000);
	assert.equal(calls, 2, 'a piece a player is waiting for still starts in no-room mode');
	await new Promise((r) => setTimeout(r, 30));
	assert.equal(calls, 2);
	fs.rmSync(scratch, { recursive: true, force: true });
	passed++;
	console.log('ok   low disk: download-ahead starts only asked-for pieces and never re-downloads discarded ones');
} catch (error) {
	console.error('FAIL low-disk download-ahead:', error.stack || error.message);
	process.exitCode = 1;
}

/* ---- Everything mixes manga in less often than the film, TV and anime shelves ---- */
try {
	const { mixShelfPools } = loadTs('src/lib/browseMix.ts');
	const make = (prefix, n) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));
	const pools = [
		{ key: 'movies', items: make('m', 30), active: true },
		{ key: 'tv', items: make('t', 30), active: true },
		{ key: 'anime', items: make('a', 30), active: true },
		{ key: 'manga', items: make('g', 30), active: true }
	];
	const mixed = mixShelfPools(pools);
	assert.equal(mixed.length, 100, '30 films + 30 TV + 30 anime + 10 manga');
	assert.equal(mixed.filter((one) => one.id.startsWith('g')).length, 10, 'manga is one in ten, not an equal quarter');
	assert.deepEqual(mixed.slice(0, 10).map((one) => one.id[0]), ['m', 't', 'a', 'm', 't', 'a', 'm', 't', 'a', 'g'], 'manga comes after three rounds of the other shelves');
	assert.equal(mixShelfPools(pools.slice(0, 3)).length, 90, 'without manga, the three shelves still alternate evenly');
	const withEnded = mixShelfPools([
		{ key: 'movies', items: make('m', 40), active: true },
		{ key: 'tv', items: make('t', 40), active: true },
		{ key: 'anime', items: make('a', 20), active: false },
		{ key: 'manga', items: make('g', 20), active: true }
	]);
	assert.ok(withEnded.length > 100 && withEnded.filter((one) => one.id.startsWith('g')).length <= 14, 'an ended shorter shelf does not cap the active shelves');
	passed++;
	console.log('ok   Browse Everything gives manga one slot after three rounds of the other shelves');
} catch (error) {
	console.error('FAIL Browse Everything manga mix:', error.stack || error.message);
	process.exitCode = 1;
}

/* ---- a full disk while saving heard speech returns false instead of a 500 ---- */
try {
	const fs = await import('node:fs');
	const os = await import('node:os');
	const path = await import('node:path');
	const scratch = path.join(os.tmpdir(), `catalog-audit-speech-${process.pid}`);
	const speech = loadTs('src/lib/server/heardSpeech.ts', {
		'node:fs': {
			...fs,
			mkdirSync: () => {},
			existsSync: () => false,
			writeFileSync: () => {
				const error = new Error('no space left on device');
				error.code = 'ENOSPC';
				throw error;
			}
		},
		'node:path': path,
		'node:crypto': await import('node:crypto'),
		'./db': { dataDir: scratch }
	});
	assert.equal(speech.keepSpeech(42, 'en', new Uint8Array(4000), true), false, 'ENOSPC is swallowed');
	assert.equal(speech.keepSpeech(42, 'en', new Uint8Array(0), true), false, 'empty bytes are ignored');
	passed++;
	console.log('ok   a full disk does not fail /api/watch/speech with a 500');
} catch (error) {
	console.error('FAIL full-disk heard speech:', error.stack || error.message);
	process.exitCode = 1;
}

/* ---- episode stills match by number when the anime site and TMDB name an episode differently ---- */
try {
	const season = loadTs('src/lib/seasonEpisodes.ts', {
		'./askOnce': {
			A_WHILE: 1,
			askOnce: (url) => {
				if (url.startsWith('/api/watch/episode-names')) return Promise.resolve(Response.json({ 1: 'How to Get Rich' }));
				if (url.startsWith('/api/watch/progress')) return Promise.resolve(Response.json([]));
				if (url.startsWith('/api/tv/season')) return Promise.resolve(Response.json({ episodes: [{ episode: 1, name: 'Different Site Name', still: 'https://image.tmdb.org/t/p/w300/s1.jpg', airDate: '2018-04-25', runtime: 15, overview: null }] }));
				return Promise.resolve(Response.json({}));
			}
		},
		'./server/tvEpisodes': {}
	});
	const list = { title: 'Scissor Seven', seasons: [{ number: 1, count: 10 }], episodes: [{ season: 1, episode: 1, available: true, name: 'Episode 1', airDate: null }] };
	const base = { showId: 79141, seasons: [{ number: 1, count: 10 }] };
	const got = await season.playerSeason(list, 1, base);
	assert.equal(got[0].still, 'https://image.tmdb.org/t/p/w300/s1.jpg');
	assert.equal(got[0].name, 'Episode 1');
	// Specials still go by name, so a site's own special numbering doesn't take another special's picture.
	const specials = loadTs('src/lib/seasonEpisodes.ts', {
		'./askOnce': {
			A_WHILE: 1,
			askOnce: (url) => {
				if (url.startsWith('/api/watch/episode-names')) return Promise.resolve(Response.json({}));
				if (url.startsWith('/api/watch/progress')) return Promise.resolve(Response.json([]));
				if (url.startsWith('/api/tv/season')) return Promise.resolve(Response.json({ episodes: [{ episode: 1, name: 'TMDB Special One', still: 'https://image.tmdb.org/t/p/w300/special.jpg', airDate: null, runtime: null, overview: null }] }));
				return Promise.resolve(Response.json({}));
			}
		},
		'./server/tvEpisodes': {}
	});
	const specialList = { title: 'Show', seasons: [{ number: 0, count: 1 }], episodes: [{ season: 0, episode: 1, available: true, name: 'Site Special One', airDate: null }] };
	const specialBase = { showId: 1, seasons: [{ number: 0, count: 1 }] };
	assert.equal((await specials.playerSeason(specialList, 0, specialBase))[0].still, null);
	passed++;
	console.log('ok   episode stills match by number when the anime site and TMDB name an episode differently');
} catch (error) {
	console.error('FAIL episode stills fallback:', error.message);
	process.exitCode = 1;
}

console.log(`all ${passed} audit fix checks passed`);
