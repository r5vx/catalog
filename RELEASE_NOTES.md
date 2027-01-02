# What's new

Notes for the next release go under **Unreleased**, aimed at whoever is using
the app — what changed for them, not what changed in the code. Sort them under
`### New`, `### Improved` and `### Fixed`, one short line each (no show names
unless they help), and put changes to one part of the app together under its
name: `- **Player**` with the changes indented beneath it.
Name the update on the heading line: `## Unreleased - Skip Intro and faster loading`.
`npm run release` takes that section, publishes it as the release description,
and stamps it with the version number, date and that name. It refuses to run
without both.

## Unreleased

## 4.20.1 — 2027-01-02 — Steadier 4K playback, a calmer Home and cleaner Browsing

### New

- **Library**
  - **Anime tags:** anime in your library now carry AniList's own tags (Isekai, Time Skip, Slapstick and many more), so you can filter by them in the Filter menu. Anime already in the library fill theirs in quietly in the background.
- **Live TV**
  - **Replays filter:** Replays has its own sport filter, separate from the schedule. Click the picked sport again to clear it.
- **Browse**
  - **Genre and tag filters for every tab:** Movies, TV Shows, Anime, and Manga & Webtoons each have their own genres. Anime also has AniList tags such as Isekai, Time Skip and Mecha, and every tag is shown and searchable.
  - **Everything categories:** hide Movies, TV Shows, Anime or Manga & Webtoons from Everything with the checkboxes in its Filter menu. They also leave the tabs, Load more and Random, and Clear all brings them back.
  - **Library slider:** choose Show all, hide watched/read, or hide everything in your library (including Want to watch/read).
- **Services**
  - **TMDB guide:** Settings → Services shows the annotated pictures for each step large enough to read without clicking, with click-to-enlarge still there. Step 4 shows the whole screenshot with the example words to copy, and the guide and Welcome both say plainly that **no real information is needed** — any name and a summary of 8 or more characters works. The welcome page lays out exactly how to get a free key, with direct buttons for creating a TMDB account and opening the API settings.

### Improved

- **Browse filters:** the Filter menu is roomier and easier to read, with larger genre and tag buttons, clearer year/type/status controls, and a Done button in the footer. The tags wrap in the panel instead of having a second scrollbar inside it, so there is only one scrollbar. Hovering no longer covers the controls with long tooltips.
- **Browse speed:** Manga & Webtoons filters are much faster — Josei, Shounen, Shoujo and Seinen now go straight to MangaDex instead of waiting on AniList, so Josei then Clear all updates right away. Manga pages stay cached briefly even when their nicer covers are slow, and the loading line shows as soon as a filter or Clear all is clicked. Movies, TV and Anime filter pages also share their cache correctly when no filter is set.
- **Random:** the Random box now pops in, presses under the pointer, visibly recoils when clicked and shakes while picking, with **Picking one…** under it.
- **Browse:** in Everything, manga now appears after every three rounds of Movies, TV and Anime (about one in ten titles) instead of taking an equal share of the page.
- **Home:** Continue watching, Continue reading and the other Home rows are stacked in one full-width, left-aligned column again, with the Friends strip heading matching the other section headings, instead of narrow centred columns.
- **Notes:** typing above a picture no longer scrolls your words under the toolbar or hides them.
- **Comments:** "View on …" links are quiet links now, not a bright button on every comment.
- **Friends:** names under Friends watched lately open that friend's profile, and an empty Friends page has one Add a friend button instead of two.
- **Player:** Send feedback now sits quietly in the player's Settings menu instead of on the playback controls. Stream info and File sit together at the very bottom of player Settings. The episodes sidebar starts hidden when you click Watch; use the Episodes button in the bar to open it and Hide to close it.
- **Title pages:** episodes are always shown straight away again. Episode previews now show for anime whose episode names differ between sites (no more grey boxes).
- **Playback:** Vidfast copies download ahead on more connections, so slower 1080p servers keep up better.

### Fixed

- **Sources:** every source was checked live (movies, TV, anime, manga, live and subtitles). None has stopped working; Cloudflare-protected sites still work through the app's browser session. Fanyme's first check now waits up to 50 seconds for its slower browser-session pages and retries on the next visit (the first lookup can take about 50 seconds, then is cached), so it no longer says there was no answer while it is finishing.
- **Desktop app:** closing while a source lookup was finishing no longer leaves an "Object has been destroyed" error report. Force-ending Catalog's helper processes from outside (Task Manager or antivirus, exit code 1) no longer files a "Desktop app error" on the next launch.
- **Playback:** if the disk is full while saving heard-speech data for subtitle timing, Catalog now skips saving it instead of showing a 500 Server error; playback carries on.
- **Anime:** Chinese animation such as Scissor Seven is treated as anime again, so its specials are found and named properly instead of all showing Not available.
- **Playback**
  - Showbox copies with both AAC and Dolby sound now start on AAC and fall back to another sound format before switching copies, fixing a "Changed copy by itself" error.
  - A real 4K Showbox copy of Doomsday is no longer labelled CAMRip — DCPRip copies say DCPRip, and its in-cinemas warning no longer calls them camera recordings. The camera warning no longer flashes over the picture when pausing or moving the mouse; when it applies, it sits quietly in the Sources menu.
  - Doomsday's 4K Showbox copy was slow and buffered because Showbox downloaded six picture pieces at once over one connection each (about 1 Mbps per connection, ~13 Mbps in total from Febbox) while the 4K level needs ~9 Mbps. Showbox now downloads one picture piece at a time over up to 20 range connections, with its sound piece alongside but only as far ahead as the video's timeline: a real-piece probe fetched each 10.4 s 4K piece (8.7–12.7 MB) in ~4.7–7.1 s with 20 connections instead of 20+ s, and a built-server 90 s playback simulation of the 4K HEVC level with AAC sound ran with no stalls or errors (opening pieces in 0.2–1.2 s, the first 12.7 MB piece in 2.6 s, later pieces served from the download-ahead pool in 0.0–0.4 s). This also fixes the 30-second piece wait reported on the previous test build. When the disk has less than Catalog's 5 GB free reserve, it no longer downloads ahead and throws pieces away or re-downloads the same piece; it downloads only what playback asks for. A 4K Showbox file now starts on its 4K HEVC level with AAC sound (~9 Mbps) when the PC decodes HEVC and the level is at most 10.5 Mbps; heavier 4K levels stay a manual Resolution choice, and 4K/1080p/720p/360p are each listed once. If a 4K HEVC start hasn't begun in 18 seconds, or a 4K auto-start keeps stopping, Catalog lowers itself to 1080p H.264 AAC with a “Switching quality…” note. The 1080p Showbox file is still Febbox's ~3.4 Mbps H.264 transcode; Vidfast's 4K (~16 Mbps) copy is also among the sources.

## 4.20.0 - 2026-12-30 - Auto captions, more languages and steadier playback

### New

- **Subtitles**
  - **Captions from the audio:** make captions for any copy with no matching subtitles, in your subtitle language, from the Subtitles menu. They run in the background and turn on when ready. The speech model handles 25 languages and translates captions where available.
  - **Live captions:** live channels and one-file replays can show captions made from their sound; channels with their own captions keep those first.
  - **YouTube captions:** films free on YouTube Movies offer YouTube's captions on other copies too, even when the YouTube upload itself can't play in Catalog.
- **Manga & Webtoons**
  - **MangaDex:** read manga, manhwa and manhua in dozens of languages, in your subtitle language by default, with a language picker.
- **YouTube Movies:** free films on YouTube's Movies channel now show as a source; copy-protected ones open on YouTube instead.
- **Friends:** a **From friends & replies** section on the Friends page keeps recommendations, replies and lists after they are cleared on Home. Delete a notification permanently with its trash button or right-click; likes on your comments now send a notification too.
- **Feedback:** press the feedback button while watching (or choose it in player Settings) to send a comment or problem report straight to the owner, with what was playing included.
- **Language:** Settings → Language has an **Audio** choice; pick the language you want to hear first, and Movy's matching dub comes first.
- **Live TV:** **TDTChannels** adds Spanish and international live channels to Channels and search on computers, phones and TVs.

### Improved

- **Player on phones and TVs**
  - Streams from your computer share the connection better: fewer read-ahead pieces, one request per piece, and slow pieces get more time.
- **Live TV**
  - Replays include older NFL games (Pro Football Archive, NFL-Video) and about 8,000 Internet Archive events.
  - Live channels and games appear in Continue Watching, reopen where you left them, and off-air channels move on or say why sooner.
  - Replays open sooner and older NFL-Video games start from a working server.
  - Search on Fire TV includes Replays; phone replay cards show two per row; the Roku app searches all Replays and plays channels from their playlist.

### Fixed

- **Friends:** the watched line now includes you ("You and Ann watched this").
- **Torrents and debrid**
  - English releases no longer fall behind other languages or IMAX copies.
  - TorBox, Real-Debrid and AllDebrid reuse existing torrents and add cached or playable files correctly.
  - Nyaa parses seasons and film titles better, lists anime other sources lack, and names subtitle languages inside files; Stremio addon changes apply at once and keep query strings.
- **Downloads:** range-ignoring links still download, brief playlist failures retry, and parts from different copies can't mix.
- **Player**
  - Movy's sharper copy no longer takes over while slow, and 7Movies plays from Rigel's faster server first.
  - Quick scrubbing no longer triggers false freeze recovery or reports; jumps inside loaded video start at once.
- **Subtitles**
  - Captions from audio are more accurate, better timed and about twice as fast, with progress, time left and automatic turn-on.
  - Captions also work for muxed streams, use the sound track you're hearing, and no longer default to English CC dub captions on Japanese audio.
  - Auto-timing keeps good timings through noisy stretches, long lines, songs, signs and skips, and handles Movy's DASH sound from the start.
  - Background word timing no longer grows in memory; TV plain captions keep karaoke lyrics readable.
- **Manga & Webtoons:** once every chapter of a whole manga is saved, the download options are replaced by the result.
- **Skips**
  - Skip Credits and Skip Intro avoid ties and wrong-cut timings, handle post-credit scenes and previews, and keep comparing until the full ending is found.
  - On TV, the computer compares the sound track actually playing.
- **Sources:** AniPM tries alternate mirrors together, now including its lite and beta addresses when the main site refuses.
- **Problem reports:** fewer noise reports from half-saved places, phone logos and full disks.

## 4.19.4 — 2026-12-28 — Less noise, more control

### New

- **Browse:** Right-click a tab to hide it, or choose your tabs in Settings → Personalization → Browse.
- **Manga and anime:** Two switches in the same place hide manga or anime everywhere, on TVs and Rokus too. Friends' profiles, lists and what they're watching, and the Add page's search, leave them out too.
- **Wrapped:** A longer look back at your year: your longest single sitting (hours, episodes and date), biggest binge, the show you keep going back to, the one you waited longest for, and a year-in-review persona — with the year on every card.
- **Your own profile:** Export your profile from a shared Catalog and import it on your own computer, or add it as another profile here. It brings your library, progress, ratings, lists, likes, hiding and settings. Online users moving out can also save a recovery code in Settings → Online to keep their account, friends, lists and profile without the family's join code.
- **Fire TV:** The Downloader code (**5785169**) is always shown in Settings → TV and phones, with a Copy button and the short steps, and on the Settings overview.

### Improved

- **Twitch:** The ad a channel opens with is covered by the stream's own recording, with sound, instead of up to a minute of black. It gives way as soon as the live picture plays, and pauses with the player. Channels that keep no recordings still wait.
- **YouTube:** Ads are taken out before a video starts, instead of being covered and skipped.
- **Player**
  - When Showbox is slow to answer, another copy starts after a few seconds, and Showbox's join Sources when they come. One title's Showbox trouble no longer makes another look unavailable.
  - Internet Archive's uploads of newer movies and shows come after the other sources, which are sharper, even when an upload measures sharper.
  - A video that stops loading gets a fresh link first, and a slow one is given time instead of being cut off. A ready picture that stops moving is nudged and rebuilt by itself, and playing at 0.25× no longer looks frozen.
  - A movie never moves to a copy recorded in a cinema.
- **Downloads:** A lost connection doesn't end a download. It tries again by itself, and the next one goes on meanwhile. A video that has gone or won't play says so at once instead of retrying for half an hour.
- **Friends:** The posters under "watched lately" start on Large.
- **Title pages:** The picture behind the title starts on Large.
- **Problem reports:** More kinds of problems report themselves, such as failed downloads and updates, clicks that didn't save, and trouble in YouTube and Twitch. A burst of the same server error sends one report.
- **Phones:** Menus, dropdowns and filter panels now stay on screen. A film's **Add to library** menu and the Add page's card menus open upward near the bottom, Browse and library filters become bottom sheets, and the player's Sources and Settings fit inside the screen. The printable list scrolls sideways as a readable table instead of squeezing its columns.
- **Browse filter:** A new **Hide watched / read** switch in Browse's Filter leaves out titles you have already watched (Completed, Rewatching or Caught up) and manga marked Completed or Caught up. It applies to shelves, search, manga and Load more, and stays on between visits.
- **Subtitles:** On a HiAnime English dub, captions made for the dub are offered first and turn on by default; when HiAnime only returns the sub's own translation again, it isn't passed off as dub captions and no longer turns on by itself. A dub that never had its own captions no longer turns on the sub's automatically. Switching to another copy (a whole film to one of its parts, or to another source) now loads that copy's usual captions instead of leaving the previous copy's subtitle showing.
- **Anime films in parts:** Films told in several parts (like Memories, three segments) list each part on HiAnime, AniPM, Animegg and AnimeSuge as its own labelled copy (Part 1, 2, 3; Japanese audio and the dubs each site has). The Sources menu writes **Part 1**, **Part 2** and **Part 3** on each copy (and in the player's copy bar), in part order, so the parts no longer look like repeated copies. A whole-film copy (Showbox, 7Movies, Movy, Internet Archive) is still chosen first by itself instead of starting on just Part 1, and uses a full-film subtitle instead of one segment's. Each part's captions list shows that part's own files (not the whole film's), and its revised English translation — the one the 2021 dub was made from and timed to each part — comes first and turns on by itself for every site's part, instead of the whole film's older subtitle.
- **Player**
  - Stream info now shows the player's own notes only. Showbox's sign-in chatter, cookie names and raw download replies are left out (they stay in problem reports), and a repeated error is said once.
  - A copy whose picture keeps failing to decode (HEVC/x265) hands over at the same spot to a plain H.264 copy when there is one, and HEVC files are skipped on devices that can't decode them. On a phone, a copy with only another language's sound no longer moves to a 4K HDR stand-in while a plain copy is listed.
  - Showbox's daily file links are no longer spent fetching every other quality of the episode or measuring the next episode's Showbox file ahead, so its "limit of 10 files" is far less likely.

### Fixed

- **Subtitles:** Switching to a film's part copy, or between parts or sources, now brings up that copy's own captions (the revised translation for that part) by itself instead of keeping the previous copy's subtitle. A whole-film copy no longer defaults to a single segment's subtitle (such as `Ep.3 Cannon Fodder`).
- **Title pages:** The "episodes left" line no longer disappears for a moment when you pick another season.
- **Twitch:** "Duplicate tab" no longer opens an empty tab.
- **Downloads**
  - Parts of two different copies can't end up in one file anymore, and a fresh link that leads to another copy starts over on that copy.
  - "Try again" works after a download stopped near its end, and removing one that's running clears its files.
- **Manga and anime:** Hiding them everywhere now also leaves them out of a friend's profile and catalog, public and sent lists, "watching now", person pages, the Add page's search, notifications, Wrapped, the New page and the whole catalog when every Browse section is hidden. A list whose titles are all hidden can still be shared and says why it looks empty.
- **Sources:** AniPM's and Fanyme's copies start again when their first address refuses.
- **Fire TV:** Updating the TV app from Settings no longer stays on “Installing…” forever. A stalled install times out and is tried through Android’s own installer session, package verification is paused only for that install and put back, and a dropped status check no longer freezes the page on “Installing…”.
- **Mac:** Rive’s security check and lookups stay truly hidden instead of opening windows that showed the verification page and then started playing the film. The other unseen helper windows (AllAnime, Febbox) are kept hidden on macOS too, and an automatic Cloudflare check that fails to click itself now gives up quietly on macOS instead of showing its window.
- **Phones and the iPhone app:** A blank page while Tailscale or Catalog is still coming up now retries by itself, then shows the no-connection page or the reach notice. Coming back to the app reloads it instead of leaving it white.
- **YouTube:** Inside the iPhone app, its page opens the app's own YouTube instead of saying YouTube isn't on the iPhone yet.
- **Phones:** Ten-star ratings and the Preview button on Settings → Personalization are easier to tap on a small screen.

## 4.19.3 — 2026-12-27 — Faster starts, better subtitle timing and sideways full screen

### Improved

- **Home**
  - Poster rows and friend notifications scroll with arrow buttons instead of scrollbars.
  - You can clear friend notifications one by one, or all at once with Clear all.
  - The Home slideshow stays a solid poster over your theme or background, instead of fading out and letting the theme show through.
- **Player**
  - A film starts as soon as Showbox's copy is ready, instead of waiting for every other source to answer. The other copies join Sources while it plays.
  - Pressing Watch on a title page that is still checking its sources starts playback at once instead of waiting behind the check, and a copy picked by hand stays that copy.
  - A YouTube source picked by hand is the one that plays, also when the title is opened by its link.
  - The full screen button turns an Android phone sideways, also when its auto-rotate is off, and leaving full screen turns it back.
- **Subtitles**
  - Auto-timing hears speech properly in 5.1 and 7.1 sound, and works with Pluto TV's sound and with copies that have several audio languages.
  - It starts sooner on 7Movies' HEVC copies, and adjusts quietly instead of showing a message.

### Fixed

- **Sources:** Animegg lookups wait for its slow pages instead of giving up and saying "no answer".
- **Subtitles**
  - Auto-timing keeps a timing that fits through long stretches with little talking (action scenes, openings and the like), instead of calling right subtitles a mismatch after a few minutes, putting them back out of time and swapping them for others.
  - English subtitles come on by themselves again for anime films whose English and Japanese titles are the same (*Akira*).
  - Sound read from HydraHD, Pluto TV and Plex copies is placed on the right second from the first piece on, and starts afresh after a jump.
- **Phones:** The player's full screen and picture in picture buttons are no longer past the edge of the screen when the phone is upright.
- **Player:** Pressing Watch while a film's page is still looking up its runtime and cinema details no longer waits for them or leaves a copy marked as the wrong cut.

## 4.19.2 — 2026-12-25 — Whole manga downloads and steadier TV playback

### New

- **Pictures:** "Recently used" under your background, logo, app icon, profile picture, banner and page background: pick one you took away again with one click.
- **Manga**
  - Download all chapters of a manga at once, from its page or from the reader. Chapters you already have are skipped.
  - Stopping it and starting again goes on from where it stopped, also in a browser (from the next batch there).
  - Each chapter shows its own comments, from the readers on Atsumaru and Weeb Central, with their replies.

### Improved

- **Manga reader**
  - Zoom from 30% to 500%, in every layout.
  - In full screen the controls come back when you move the mouse, and hide again after a moment.
- **Player:** Fetching ahead only starts for free sources; paid, torrent, add-on and YouTube copies are left alone until picked.
- **Theme:** Clown's background is a big top with a lit ring, flags and balloons, without the clown.
- **What's new:** The card after an update says which part of the app each line is about.

### Fixed

- **Player**
  - Pressing Watch soon after opening a movie's page no longer waits up to 12 seconds.
  - A film left halfway keeps its place on the TV and Roku, also when another film has the same name.
  - Tubi plays on the Fire TV again.
  - A slow piece no longer makes a film keep stopping to load on a TV, and films keep loading ahead while they play.
  - An episode that reaches its end on a TV no longer starts again from 0:00.
- **Subtitles:** Auto-timing works again for HydraHD, Pluto TV, Plex and Tubi copies, and starts sooner on a TV.
- **Manga**
  - Continue reading works again when the site you read on doesn't answer or numbers its chapters differently ("Episode 15" and "Chapter 15" are the same place).
  - The list of chapters goes all the way down to chapter 1 in long manga.
  - Zooming in no longer stops at around 115 to 145% with two pages side by side, and works in original size.
  - Zooming out, settings and the other controls work in full screen.

## 4.19.1 — 2026-12-24 — A big round of fixes

### New

- **Theme:** Clown, a red and cream big top with a grinning clown in a ring of lights. His eyes follow your mouse.
- **Undo:** For ten seconds after you remove a title or a manga from your library.
- **Title pages:** Mark an episode, or everything up to it, as watched: right-click it, or use its menu on a phone or a TV.
- **Home:** Every card has a ⋯ menu, on phones too, and titles that aren't in your library have Mark completed and View details in it.
- **Player keys:** C turns subtitles on and off, J and L go back and forward 10 seconds.
- **Manga:** Webtoons open as one long strip by themselves.
- **Replays:** The ones from official channels play on TVs and the Roku, keep your place, and show in Recently watched and Continue watching.

### Improved

- **Player**
  - The phone player keeps its top bar on one line, keeps the episode list closed by default on a narrow screen, and turns Android to landscape while a video plays.
  - Every episode plays the sharpest copy in the language you picked for the show, until you pick another one. The Roku does the same.
  - Picking a copy that isn't the sharpest keeps its source for the next episodes.
  - Your speed stays on for the next episode, another copy and the mini player.
  - Space and the arrow keys work right after you use a slider.
  - You can jump anywhere in a YouTube video, also before that part has loaded.
- **Subtitles**
  - Your subtitle language is looked for by itself, so popular movies have it far more often. Anime starts with it when there is one, not always in English.
  - The language you pick stays for the next episodes.
  - MicroDVD files work, and a subtitle file of your own that can't be read says so.
- **Continue watching:** Episodes you mark as watched by hand move the show on to the next one, on your other computers too.
- **Profiles on phones:** Add and Import fill each person's own library, with their own counts, sorting, manga and watch list ticks.
- **Live TV**
  - Each game is listed once, with every site's channels in it, and many more channels say which country they're from.
  - College football and basketball, pay-per-view fights and TheTVApp's big fights are listed, with scores and pictures for more games.
  - Games say overtime and Just ended, and 24/7 channels have moved to Channels.
  - Every game has a ⋯ menu, on phones too.
  - Search works in your language and without accents.
  - StreamFree and OnDemand can be turned off in Settings → Sources.
  - The 18+ placeholder channels one site lists are left out of Channels, search and the TV and Roku lists.
- **Replays**
  - Soccer matches show their day, and the newest stand at the top.
  - Search works without accents.
  - One left halfway can still be continued after it has left the list.
- **Watching together**
  - The sleep timer shows for everyone who's online.
  - A Join or Watch along that can't work says why.
  - When a friend looks at another page, the others hear why it stopped, and they're back in step when they return.
  - Join works in the mini player, and opening or closing it no longer pauses the others or ends the room.
- **Messages:** Press Enter, or click a message, to answer whoever just wrote to you, also during a movie.
- **Comments:** Delete asks first, and spoilers from other websites stay hidden until you click them.
- **Friends' profiles**
  - A friend's song plays on your phone, instead of out of the computer.
  - Someone reading a manga is shown as reading it.
  - Remove friend asks first.
- **Manga**
  - In the reader, full screen keeps the page arrows and progress bar, zoomed pages keep both page arrows, and arrow keys turn pages straight after a chapter link.
  - Chapters from MangaDot can be downloaded, more than 25 at a time, and a download says when pages are missing.
  - A long strip opens again on the page you left, and the last page marks the chapter as read.
  - A chapter saved as one long picture stays sharp.
  - A big manga library opens faster.
- **Speed:** Pages open faster. The player is only loaded when you watch something.
- **Look:** Real icons instead of typed arrows, ticks and stars.
- **Languages**
  - Every line is translated, and dates, countries and awards follow the language you picked.
  - The right-click menu, Catalog's own questions, the YouTube window, messages from the friends server and the phone's offline page are in your language too.
  - Words with the wrong meaning are corrected in all 12 languages, and messages call every button by the name on it.
  - Names of titles and people stay as they are, even when they're also a word.
  - Descriptions on your library's title pages are in your language too.
- **Roku:** Its settings, buttons and messages are in your language, and subtitles start in the language you picked for them.
- **TV**
  - Back returns to the title you opened, on every page.
  - A show opens on its latest season once the episodes are out, and "Watched" lists caught-up and rewatched shows too, on a Roku as well.
  - The Live TV schedule renews itself.
- **Messages from Catalog:** Clearer words when something won't play, and in Settings.
- **Phones and tablets:** Tidier headers, tabs and cards, and every title page has the same top.
- **Title pages:** Copy title is in the right-click menu at the top of every one.
- **Search:** Going back keeps what you searched for, and "/" goes to the library's search box.
- **Browse:** Random starts with the genre you're filtering by.
- **Settings:** The last plain browser dropdowns match the rest of Catalog.
- **Friends' files:** They open in the library's Friends tab, with more ways to sort them. A single one opens by itself.
- **Manga on phones and tablets:** Chapters download to the device itself unless you pick the computer's folder. Chapters kept on a phone are listed in Downloads, where you can remove them.
- **Downloads**
  - Download on a title's page gets the language you watch the show in, with subtitles in yours. An anime's official subtitles come along too.
  - Copies that can only be watched, like YouTube's, are no longer offered.
  - Watched episodes say when they're deleted, and Delete on a phone asks first.
- **Storage:** YouTube videos and torrents are listed, and count toward the limit.
- **Want to watch** is called that in every menu, on the TV too. Some said watchlist, which is another page.

### Fixed

- **Safety**
  - Other websites and devices can't change or read more of Catalog than they should. Setting a PIN is still a good idea on a shared Wi-Fi.
  - A full backup with locked notes in it asks for your PIN, and other devices need the current PIN to change it.
  - Notes stay with the owner's profile: family members' phones and TVs no longer show the Notes tab or can open or export Notes. Locked pages still ask for the PIN, PDF exports use your own list, and removing the PIN unlocks locked pages.
- **Sources**
  - Rive copies play again instead of failing with a demuxer error, and AniPM and AnimeSuge skip subtitle playlists and find their video.
  - Live TV uses Chrome's user-agent and follows DaddyLive's moved player, so NFL Network and other channels play and seek again.
  - OnDemand live channels whose pieces come as a tiny PNG cover over MPEG-TS packets play again (NFL Network).
- **Player**
  - A picture that freezes while it should be playing is nudged or rebuilt within a few seconds, even when the browser doesn't say it is waiting.
  - YouTube copies start again: YouTube shows some computers another first page. One you've left stops downloading, and a resumed video opens at your place instead of starting from the beginning.
  - Anime starts in Japanese again instead of the English dub, and each show remembers the language you pick for it.
  - A show opens on the source you left it on, not always on Showbox.
  - Default captions: "Always on" turns them on for everything, as it says.
  - Subtitles no longer start by themselves in the English dub of an anime.
  - Auto-play: the next episode starts by itself again after one plays to its very end. It stood still at 0:00.
  - A show you haven't played in Catalog yet opens at the episode your library says you're on, not at the first.
  - Watching a show again, Continue watching and Watch stay at the episode you're on.
  - Watch starts a finished show at its first episode, not on a special.
  - Picking an episode you've already seen plays that one, not the next, and the next one no longer shows as watched for a moment.
  - After the next episode starts by itself, Back and Now playing go to that one.
  - With 4K as the default quality, a weak movie gets a sharper copy again, also while you're online.
  - Add to library puts a show down as Watching, at the episode you're on, not as Completed.
  - A movie you finish while the connection is down is marked as watched later.
  - Fast-forward stops when another episode starts.
  - Changing a note's title on another device is kept in its version history.
  - Downloads pick each show's language from the title itself, and a resume sent through another copy keeps its place.
- **Library**
  - Finishing a show again counts, however you end it, and one that's still coming out goes back to Caught up.
  - Two titles with the same name each keep their own picture, status and new episodes.
  - Escape closes every right-click menu.
- **Watching together**
  - A friend's pause stays a pause, and yours reaches them, also after a lost connection.
  - Joining while your video still loads no longer throws everyone back to where you had left it.
  - The video no longer jumps back every few seconds when someone plays it faster.
  - A new room starts with an empty chat, and ends when everyone has gone.
- **Messages:** Older ones stay when a new one comes in, and a slow server no longer reads as "No friends yet".
- **Comments and Recommend**
  - A comment that couldn't be posted says why and stays in the box, and what you were writing stays with its title.
  - Votes and Delete always reach the right comment.
  - "From the web" shows reviews of this title only.
  - Recommend works for the next title too, and says why when it can't send.
- **Friends' profiles**
  - A friend's song no longer starts over when the page renews itself or you give them a nickname, and its volume stays at 0 when you put it there.
  - Songs of friends stay ready for everyone in the house, not only for whoever looked last.
  - Only Save saves your profile: Enter in a box no longer does, and Cancel stops a song you were trying.
  - What you change on your profile on one computer stays changed on the others: a new page background shows there, and Edit profile no longer puts an older look back.
  - A nickname begun for one friend no longer turns up on the next one's page.
  - The page of someone who's no longer a friend closes.
  - A friend's library says when the server couldn't be reached, instead of "Nothing shared yet".
- **Home**
  - What friends sent you stays there when their server doesn't answer.
  - This week's anime is there right after midnight too.
  - Continue watching stays hidden after you dismiss it, and comes back if the list brings it back.
  - On a family profile, More like this no longer offers a View entry link that only reloads the title.
- **Settings → Playback:** It shows what the player really does, and changing one setting no longer turns on another.
- **Saving:** When a change can't be saved, Catalog says so and puts it back.
- **Notes**
  - A page open on two devices no longer loses what the other one wrote: it's in the version history.
  - A picture that can't be added says so, and several can be dropped in at once.
- **Browse:** Picking a genre after scrolling down shows only that genre, and Escape closes the heading style menu again.
- **Messages:** A message box left open when a room ends no longer addresses the empty room or silently drops what you type.
- **Adding titles**
  - The Add page no longer comes up empty when the next search has nothing of the kind you picked.
  - Another movie with the same name and year no longer counts as the one you have.
  - Titles added from someone's page come with their description, and ones that aren't out yet go to Want to watch.
- **Family profiles**
  - Adding something you've finished to Want to watch no longer undoes it, and what you start watching moves to Watching.
  - Choosing someone else on a phone or TV no longer leaves the last person's messages on the screen.
- **Live TV**
  - American games are no longer hidden from the USA list.
  - Long games stay listed until they're over, and finished ones leave Recently watched.
  - The sports you pick stay picked.
  - The computer only listens to a game while captions are on.
- **Replays**
  - The newest ones no longer vanish for an hour when a site is slow.
  - Two with the same name keep their own places, and one that won't start has Try again.
- **Manga**
  - Pages no longer come up empty after AniList was busy.
  - Upcoming, and tags to leave out, work in Browse.
  - Escape leaves full screen, and changing the status on Details no longer takes you back to Chapters.
- **Pictures:** One that's too large or of the wrong kind says so, for posters, backgrounds and logos.
- **Right-click menus:** Setting Home or Library as the start page and switching to the sidebar work.
- **Showbox sign-in:** Removing it sticks, a friend's key you pasted stays, and a key is checked when you paste it.
- **Online:** Turning off "Show friends my library" works even when the connection was down, and a switch that couldn't be saved says so.
- **Closing Catalog:** Your place in a video and the last words of a note are kept when you close the window.
- **Phones and tablets**
  - Tapping the corner of a poster no longer removes, completes or adds the title.
  - Copy buttons work.
- **Roku**
  - A replay keeps its own place even when two games share a title.
  - The menu opens in every language.
  - The Source menu lists every source right away.
  - A replay that won't play says why, in your language.
- **Watched offline on a phone:** It no longer replaces a newer place from another screen.
- **YouTube:** The wall of pictures shows new videos again.
- **Downloads:** One that's refused says why, and subtitles have real apostrophes instead of codes.
- **Manga kept on a phone:** Chapters of a series with a long name no longer replace each other, and a page that didn't download is no longer left out without a word.
- **Friends' files:** One that can't be added says so.
- **Export:** On someone else's profile it holds their own list.
- **Titles without a poster** show their name.
- **Title pages**
  - A movie opened from Browse shows its own reviews, not a TV show's.
  - What you just watched or marked shows at once.
  - The number of episodes left is right, and a show that has ended no longer says it's still running.
  - Playing or marking a special does only that one.
  - Source names have their spaces back.
  - Watch and Download are always for the title you're looking at.
- **People's pages:** Remakes and sequels no longer count as the movie you have, and only what you've watched is counted.
- **Cast lists:** Shows that listed actors who aren't in them get the right cast back.
- **Pictures that can't be loaded** no longer show a broken sign.

## 4.19.0 — 2026-12-22 — A new look, YouTube picture in picture and sources that play again

### New

- **Title bar (Windows):** Catalog has its own title bar that follows your theme. Pick any color for it, or turn it off, in Settings → Personalization → Layout.
- **Picture in picture**
  - YouTube plays in a small window on top with all of YouTube's own controls. Use the button in the tab strip or Ctrl+Shift+P.
  - Twitch has a picture in picture button too.
- **Restore a backup:** Settings → Library brings a full backup back. It shows what's inside first and keeps a copy of your library as it is now.
- **Sleep timer:** In the player's settings: 15 to 90 minutes, or the end of the episode.
- **Time left in a show:** Title pages say how many episodes are left and about how long they take.
- **Filler and recap episodes:** Marked on anime title pages, on computers, phones and Fire TVs.
- **Anime sources:** AniDream and Animegg, with series, movies, OVAs and specials, subbed and dubbed.
- **Game leaderboards:** Back for Guess the Anime, Catasong and Freeze Frame, with only you and your friends.
- **Name outline:** A dark or light outline keeps your name readable on any background (Edit profile → Name style).

### Improved

- **Look:** One set of icons everywhere, matching buttons and menus, and red for anything that deletes.
- **Settings:** Every section uses the same compact rows, with dropdowns instead of long rows of buttons.
- **Speed**
  - Catalog opens sooner, and pages load less at once.
  - Episode lists show up faster, and anime starts from the first source that's ready.
  - Live games open their channels right away, and a dead channel moves on to the next one in seconds.
- **Audio language:** Audio follows Catalog's language, then English, then the original. The separate audio choices are gone.
- **Home:** Right-click anywhere in a section to hide it. Right-click the slideshow to bring it back.
- **Friends**
  - Friend cards use their whole banner again, offline friends too, and dark names are readable on them.
  - A friend's profile uses their own highlight color, and Try their look includes their title bar.
- **Browse:** Trending manga ranks what's popular now, and All-time popular really covers all time.
- **Movie copies:** Cut names only show when there's more than one cut, and camera recordings say CAMRip.
- **Keyboard and reading:** Every dropdown works with the keyboard, faint text is clearer, and small buttons are easier to press.
- **Phones:** The library's filter buttons fit on one row.

### Fixed

- **Sources**
  - Showbox plays again after its video site moved to a new address.
  - Movy, 7Movies, HydraHD, KickAssAnime and Pluto TV find and play their copies again.
  - A Showbox copy that was removed is skipped in a second or two, and the next source plays.
  - Internet Archive no longer picks a different movie with a similar name.
  - AllAnime is gone, since the site stopped working.
- **Live TV:** Changing channels starts playing instead of staying paused, and adverts or off-air slides no longer play in place of a channel.
- **Skip Credits:** Comes up when the credits really start, not minutes early or late.
- **Continue Watching:** Episodes resume faster, and a show leaves the row when you finish or rate its last episode.
- **Picture in picture:** Keeps playing while you browse, shows both subtitle lines, and stops the sound when you close it.
- **Mini player:** Closing it no longer changes the page you're on.
- **YouTube:** Videos no longer get stuck at 144p.
- **Sidebar and Library:** The extra buttons from 4.18.1 are gone, and Add is back at the top of the Library.
- **Light theme:** Scrollbars, menus and red buttons no longer stay dark when Windows is set to dark.
- **Languages:** App and brand names are no longer translated.
- **Roku:** When Showbox won't start, other sources are tried sooner.
- **Windows:** Looking up a link no longer leaves extra Catalog buttons in the taskbar.
- **Smaller fixes:** Escape closes the download dialog, custom logo words save as you type, subtitle style is kept after reopening, and your profile counts everything you've started.

## 4.18.1 — 2026-12-21 — Cleaner menus and sidebar fixes

### Improved

- **Right-click menus:** A cleaner look, the same all over Catalog, with checkboxes for things you turn on and off.

### Fixed

- **Sidebar:** With the sidebar on, the top of the page only has Browse, Add, Settings and your profile again, not the whole section bar.
- **Library:** The shortcuts at the top right no longer cover the cards at the top.
- **Profile songs:** Friends' theme songs no longer play by themselves. To turn that on, right-click the song, or use the profile's ⋯ menu or Settings → Online.
- **Roku:** Live channels that wouldn't start should play now, with Roku app 1.1.11 (Settings → TV and phones).

## 4.18.0 — 2026-12-20 — Manga polish, full translations and safer playback

### New

- **Personal fonts:** Add your own TTF, OTF, WOFF or WOFF2 fonts in Settings → Personalization → Text and shape and use them for headings and text.
- **Brightness:** The player's Settings menu has a Brightness slider (50–200%) with Reset, remembered on this computer.
- **Live TV:** Two more live-sports sources, StreamFree and OnDemand, in Live TV and on Roku.
- **Title descriptions:** Anime and manga descriptions are translated into your language, with an Original button to switch back to English.
- **Android setup:** The phone QR code opens an install page with a one-tap Install Catalog button, Tailscale steps and help for an old portrait-locked icon.

### Improved

- **Translations:** Every language now covers the whole app. About 1,000 missing lines were filled across all 12 languages.
- **Live TV**
  - DaddyLive's rebuilt site plays again.
  - TheTVApp's new player is recognized.
- **Manga reader**
  - The page-turn arrows and the extra zoom button no longer sit over the page when zoomed in.
  - In fullscreen, the toolbar, Settings and page counter show again on hover.
  - The end of a long-strip chapter says End of chapter.
- **Manga & Webtoons**
  - With 18+ off, suggestive titles are hidden too.
  - Trending now shows recently updated titles, different from All-time popular.
  - Roll again responds every time and shows the pick sooner.
- **Sidebar layout:** The top bar stays beside the sidebar, with the section links, Add and your profile.
- **Title pages:** Every checked source is shown at once again, instead of behind a Sources menu.
- **TV title pages:** Open faster.
- **Rive:** Its source opens in a Catalog window instead of a verification page.
- **Discord:** Sharing what you watch is on by default, unless you turned it off.
- **Games:** Global leaderboards are gone; your own best scores stay. Reduce Motion now stills the card hover motion.
- **Custom app icon:** Bigger color swatches, and picking a color no longer lags.
- **Arabic:** Filter and dropdown menus open on screen.
- **Roku (1.1.10):** The Live TV heading follows your language, a chosen audio track is kept, and a failed refresh shows its message.

### Fixed

- **Playback:** If no source answers, Watch stops loading and offers Try again instead of spinning forever.
- **Reviews:** Reviews from the previous title no longer show under a new one.
- **Manga**
  - Remove from library works even when the shown title differs from the saved one.
  - Continue reading opens the first chapter when the saved chapter is gone, instead of doing nothing.
  - MangaDot pages retry by themselves, and a failed page can be clicked to try again.
- **Catasong:** Answer tiles no longer stick out of their panel.
- **Personalization:** Long translated slider labels no longer overlap the slider.
- **Android:** The phone app turns to landscape for movies.
- **Continue Watching:** Cards no longer jump when clicked.
- **Imports:** MyAnimeList titles ending in (TV) or (Movie) now match.
- **Search:** A failed search says so instead of "Nothing found".
- **Updates:** Check for updates and the Update button recover after a failed request, and the update prompt waits for the first check.
- **Backups:** Nightly backups include your custom fonts.
- **Anime:** AllAnime's verification check is handled on the computer.
- **Source status:** Weeb Central, Atsumaru and Animegg no longer show as broken.
- **Smaller fixes:** Older messages, list undo, Browse filter count, Pluto TV paging, profile switch errors, Watch list search, hiding Wrapped, marking notices read, the YouTube wall, Library backfill, opening Twitch, tag order and TV setup's offline message.

## 4.17.0 — 2026-12-18 — Movie cuts, friend requests and better Notes

### New

- **Movies**
  - Choose between cuts such as Theatrical and Extended in Sources when the files identify different editions. Switching cuts starts at the beginning and loads the matching subtitles.
  - Movies warn you about camera recordings and screeners. If a movie is still in theaters with no known home release, even an unlabeled HD stream gets a warning.
  - See your first watch and latest rewatch on a movie’s library page. Open Earlier rewatches for the rest. Catalog starts recording rewatch dates with this update.
  - Use Watched + to record a rewatch by hand. If the movie is marked Rewatching, this also marks it Completed.

- **Friends**
  - Typing a friend's code sends them a request, and you're friends once they accept. Home tells you when someone asks.
- **Library**
  - A show you marked Completed asks on its own page if you've seen its movies and specials too. One click answers it, and it isn't asked again.
  - Importing a pasted list lets you say which shows you finished and which you're still watching.

- **Notes**
  - Web addresses turn into blue links, pasted or typed, also in pages you already have. Click one to open, change or remove it, or paste an address over a word to link the word.
  - Checklists, tables, text colors, highlights, alignment, code and a third heading size.
  - The toolbar shows what's on where you're typing, and the usual keyboard shortcuts work, like Ctrl+K for a link.
  - Type `[]` for a checklist, `#` for a heading, `**bold**`, or `---` for a divider. `--`, `->` and `...` become —, → and ….
  - Find has Replace and Replace all, and there's a word count.
- **Phones**
  - In Settings → TV and phones → Phones, use the local Wi-Fi address or set up Tailscale for access away from home.
  - Install Tailscale on Windows, sign in and set up a secure phone address with a QR code.
  - Choose whether Catalog connects Tailscale at startup and alerts you if it needs attention.

### Improved

- **Friends:** The Friends page has a calmer layout: slim banner strips above solid, readable cards; offline friends in compact rows; quiet Messages for people not watching; and one clear Watch action plus an overflow menu. Your banner, each friend's status and what they are watching stay visible. The duplicate desktop header controls are gone.
- **Online status:** The control beside My profile is now a quiet button with a chevron. Its menu uses distinct status icons, readable notes and a tick on the current choice.
- **Buttons:** Primary, secondary, quiet and icon buttons share one rounded shape, height and hover treatment. Filter and tag pills keep their shape, and each Game keeps its custom look.
- **Title pages:** The wall of source pills is now a single **Sources** button that opens a grouped menu: Available now, Check needed, Checking and Unavailable.
- **Downloads and Settings:** Suggested Download buttons are quiet text actions, and source cards on Settings use neutral cards with brand-colored icons and status.
- **Showbox:** Using Catalog without connecting Showbox still works: Browse, title checks, Watch and Sources use the other available sources, and movies or episodes with another source play without a Showbox copy or sign-in prompt.
- **Friends:** Inviting a friend to watch together now locks sending another invite for one minute, and repeat invites to the same room replace one Windows notification instead of stacking.
- **Twitch:** The desktop Twitch page now uses vaft to block Twitch's in-video ad breaks instead of only covering the player with a “Stream resumes after the ad break” message. Separate display-ad slots on the page are still hidden.
- **TV and phones:** If an update is waiting and a Roku or Fire TV app on this network is older, the update banner names the TV and links to Settings → TV and phones.
- **TV and phones:** If a TV can't find this computer, a new **Fix TV connection** button asks Windows once to let Catalog through the firewall and set the Wi-Fi to Private. The TV, Roku and phone directions use shorter, direct steps.
- **Downloads:** The temporary-downloads section now explains in one short line that they are preloaded, cleared automatically, and Keep saves a permanent copy.
- **Player**
  - Movy copies that come as DASH now play too, with their sound-track choices and Mbps shown.
  - A Watch click from a loaded title page starts the highest measured 1080p-class copy among the available sources, in your preferred audio; a source or copy you picked yourself stays picked.
  - Switching a movie's cut automatically picks subtitles for that cut.
  - A long Sources list takes up about half the screen and scrolls.
  - The next episode is ready before this one ends, so Next Episode and Skip start right away.
  - Showbox videos download to your computer while you watch, movies too.
  - A video that keeps stopping offers one fix instead of five buttons, and the message goes away once it plays.
  - A source that never starts gives way to another, or Catalog says so.
  - Automatic playback looks for your preferred audio language first, then IMAX for movies.
  - Catalog prefers native 1080p over a 4K conversion that can look dim, even across sources.
  - Movie pages preload the best ready HD copy and switch the preload when a sharper one arrives. Press Play anytime to start with what’s ready.
  - Catalog gives lower priority to copies marked as camera recordings and breaks quality ties consistently.
  - Roku tries HD copies before 4K when choosing automatically.
- **Anime**
  - Specials have their real names, pictures and order, and each one is listed once.
  - Specials that go by their own names can be found and played.
  - More seasons, specials and dubs turn up, and the list is complete the first time.
- **Sources**
  - Anime sources that only name themselves no longer sit in "Other sources": they follow the show's original audio language until a stream says otherwise.
  - A source picker now has one section per audio language; English dub comes before the other-language list so a long Japanese group doesn't bury it.
  - Movy's server copies are ranked by measured picture quality, so the best server is chosen rather than the first one to answer. A TV switches to a better server near the start of the same-length copy too.
  - Desktop and phone now search Fanyme for anime series, movies, OVAs and specials. You can also find Fanyme in Settings.
  - Watch follows split seasons and checks the selected episode for subtitle and dub options, even on long series.
  - Watch uses Catalog’s player. Site-only listings stay out of Sources, saved choices and automatic fallback.
  - Fanyme and Animegg listings show “Site only” when Catalog has no direct video.
  - Trailers open on YouTube.
  - Catalog lets Rive’s own verification finish automatically on the PC, including when you watch from a phone or TV. You can also open the selected movie or episode from the Rive badge.
  - AnimeSuge, HiAnime, Fanyme and KickAssAnime now try automatic verification on desktop.
  - 7Movies boot check has more time to finish when the browser session takes a moment to load.
  - AniPM can show a confirmed first season while it keeps looking for specials and later seasons.
  - Rive can try a different resolution on the same Direct server when a stream fails. It reloads a stalled page once if time permits.
  - Reopening a title retries unanswered AllAnime, AniPM, Rive and HydraHD checks while keeping confirmed sources.
  - Watch checks Vidfast, Rive and HydraHD for the selected episode, even if you press Play before the title page finishes checking.
  - HydraHD tries Alfa first for episodes and skips maintenance pages. If the backups also fail, the badge tells you when Alfa is down for maintenance.
  - Catalog checks Hydra 1 as well as Alfa. Click the HydraHD badge to open the matching episode on the site when Catalog can confirm it.
  - AllAnime checks video from a matching episode before showing a checkmark. Catalog reports API errors and verification requests separately.
  - AllAnime plays through the site's own page when the API declines a direct request. The check runs faster on title pages.
  - AllAnime and Rive pass Cloudflare checks automatically, the same way Showbox does.
  - AllAnime no longer shows a visible verification window.
  - Fanyme plays natively in Catalog's player instead of showing "Site only."
  - HydraHD tries more servers, in a better order, and matches each server's headers to its own domain.
  - HydraHD gives servers more time to respond, so the ones that work aren't cut off.
  - With automatic checks on, Catalog skips AllAnime copies that require verification. If you pick one by hand, your current video keeps playing.
- **Notes**
  - Pasting from a web page, Word or Google Docs keeps headings, bold, lists, links and tables. Ctrl+Shift+V pastes the words alone.
  - Undo puts the cursor back where it was.

### Fixed

- **Manga & Webtoons:** MangaDot is a working source again. Its chapter list and chapter images were blocked by the site's browser check; Catalog now loads them through its own desktop session and image proxy. Titles whose MangaDot entry has an edition label (such as `(VIZ Weekly)`, `(Tankobon)` or `(Fan Colored)`) also match again.
- **Live TV:** TheTVApp events and channels are back in the guide. The site switched to absolute links, which Catalog's schedule reader didn't recognize; it now follows them and reads titles such as `Brighton & Hove Albion` correctly. TheTVApp channels also show on games that merge with another guide source.
- **Player** — 7Movies' HEVC (Orion) copy is checked before it is offered. If that copy is dead, Catalog falls back to 7Movies' working H.264 stream and removes the dead HEVC copy from the source list instead of failing. The H.264 copy is unchanged.
- **Manga & Webtoons:** Marking a title **Want to read** no longer leaves its poster blank in the library or in lists. MangaDex's cover images now always go through Catalog's own image cache instead of its blocked hotlink address; posters saved by older versions repair themselves when their page opens.
- **Browse:** Clicking Add to watchlist now shows **Adding…** at once, instead of looking unresponsive until the title appears in the library.
- **Home:** the banner no longer changes its picture a few seconds after Catalog opens.
- **Player**
  - Starting HiAnime episodes now tries the chosen copy first instead of asking every source at once, fixing the long “Stuck loading” wait.
  - 7Movies' H.264 copies now play from its BigBang stream. Old Atlas downloads are kept apart, so placeholder pieces no longer freeze the picture.
  - Closing the Febbox login window no longer reports a video error; Catalog says no account was added.
  - Internet Archive, AllAnime and other direct-MP4 copies now show their Mbps in Sources. Catalog measures them from the file without downloading it.
  - Long credits, like the extended Lord of the Rings ones, are found from where they start, so stopping there counts as finished.
  - The picture above the progress bar is always from the video you're watching.
  - Opening Sources no longer closes the player when a copy is listed twice.
  - Files marks bitrate estimates with ≈ and keeps the playback measurement when a late estimate arrives.
  - Watch saves a new source after playback starts or a paused copy is ready. If startup stalls, it returns to your previous copy and position.
  - Unplugging headphones no longer stops a video for good.
- **Roku**
  - Resuming or picking an episode keeps the selected show and release year, even when another series has a similar title. If an older entry is ambiguous, Continue Watching opens Search so you can choose the release.
  - A video stuck buffering retries with adaptive quality when available, then tries a different source for the same episode.
  - Captions filter out unrelated shows, other releases and wrong episodes.
  - Roku 1.1.8 shows cut labels in Sources and warns about camera recordings. Automatic retries respect your selected edition.
  - Finishing a movie in your library on Roku now records the watch or rewatch on your PC.
  - Roku 1.1.9 fixes caption timing getting stuck, uses the language of the sound you chose, keeps a caption you picked after a retry, and gives slow copies more time to start. A cut movie can fall back to another source, and a failed fresh link is retried once instead of looping.
- **Movies**
  - Every copy of a movie still only in cinemas is labeled CAM / screener, including copies named only by their source.
  - Movie copies no longer show "Cut unspecified": every untagged copy is labeled Extended or Theatrical (using its measured length, then Theatrical by default). Choose the edition from Sources after pressing Watch; the old Play Extended / Play Theatrical buttons on the title page are gone.
- **Sources**
  - Rive's first check now waits up to 45 seconds for a late server answer, so a copy that appears at the 30-second mark can still play.
  - Internet Archive searches get more time; a slow search no longer makes the title page say "No answer".
  - A Movy check that times out says "No answer" until it really answers, instead of "Unavailable".
  - AllAnime and Rive pass their Cloudflare checks and play the selected episode again. Rive's servers that only offer a direct MP4 copy now work too.
  - AllAnime finds the episode's video through MKissa's own player.
  - HydraHD's selected files now load: its per-request token reaches every playlist link, and the picture wrapped around each video piece is removed.
  - Fanyme's streams play again: its FlixCloud embed loads in a frame as the site intends, and its encrypted playlist and video pieces are handled before Catalog's player.
  - HydraHD's green check now means a real video piece loaded, not just a playlist listing.
  - Source checks keep separate results for releases with the same name and year. Fanyme can find the selected release even when title search is offline.
  - Rive and AllAnime now clear an expired Cloudflare pass and get a new one instead of failing silently. Previously a pass that Cloudflare revoked would be trusted until it expired locally, blocking every attempt.
  - Fanyme streams load again. A routing mistake sent FlixCloud embeds to the wrong handler, so the page timed out every time.
  - HydraHD tries the next server when a video host rejects the relay. Previously the first playlist found was accepted even when the relay couldn't reach it.
  - Rive and HydraHD check the playlist and first video segment before offering a stream. HydraHD reports when the video server refuses playback.
  - Rive reports a server timeout (522), failed verification, rate limit or unavailable playlist separately. Other sources keep loading during the check.
  - HydraHD checks finish within 18 seconds, including time in the queue. A stalled player no longer marks an episode missing for later searches.
  - Overlapping 7Movies requests share a lookup. Slow replies time out sooner and show “no answer” separately from a refusal.
  - The Specials tab can find all nine Genshiken episodes on AniPM and Fanyme. Episodes that require a site player appear only as listings.
  - AniPM and AnimeSuge check audio options by episode, including when a dub appears later in a series.
  - Watch can find a show when only AllAnime lists it or HiAnime has a later season.
  - A slow or failed source check gets another chance while you browse the episodes already found.
- **Anime**
  - Episode names on title pages no longer belong to other episodes when a show has specials.
  - The second half of a season no longer takes the place of the first.
  - AnimeSuge works again.
  - Movies show under the right series.
  - Selecting a special keeps the episode you chose, including specials listed under season zero.
  - Regular episodes and specials can appear even when only one anime source lists them or it answers late.
  - Catalog looks for separately titled specials and keeps different releases numbered “Episode 1” apart.
  - Films no longer show twice between the episodes, once as a film and once as a special.
  - Recaps, guides and talk shows stay in the Specials tab.
- **Notes**
  - A picture keeps the size you dragged it to.
  - A numbered list that starts at 3 still does when you open the page again.

## 4.16.2 — 2026-12-14 — Fixes all over, and safer PINs

### Improved

- **PIN:** after five wrong tries there's a wait of 30 seconds, longer each time, so nobody on your Wi-Fi can go through them all. Devices already signed in aren't affected.
- **Home:** the manga row says what it is, Trending Manga & Webtoons.
- **Speed**
  - A title's page you've just been on opens at once.
  - Opening a show asks TMDB about half as much.
  - Continue Watching opens faster, most of all on phones.
  - Who's watching opens at once, however many episodes have been watched. It could take seconds.
  - Imports of hundreds of titles get all their genres and cast within a minute or two.
- **Storage:** lookups nothing uses any more are cleared out, so the library file gets smaller (by a third on a big one).
- **Settings → Sources:** each source says Online, Site down or Not reachable. A slow site no longer holds up the others. The player says when a source's own website is down, too.

### Fixed

- **Catalog:** when an error stopped the part that does the work, the window stayed open with nothing working until Catalog was restarted. One failed lookup no longer stops it, and if it ever does stop, it starts again by itself.
- **Library**
  - "+ Add to library" and Autosync add the right film for anime films. Most of them added another film with a similar name.
  - A title you renamed stays the same title, and the player knows it's in your library.
  - Finished dates are the right day. Some cards showed the day before.
  - Adding a title twice quickly no longer makes two of it.
  - Clear in Settings → Library, and the storage limit, no longer forget choices: languages, video links you added, or Let friends try my look.
  - Importing from IMDb leaves out rated episodes, games and podcasts. They came in as unrelated films.
  - Searching for a person no longer counts titles you've removed.
  - A title added by hand as Want to watch no longer gets a finished date. Nor does one marked Completed by mistake and changed back the same day.
  - An anime you put under TV Shows stays there. It went back to Anime each time Catalog opened.
- **Notes**
  - Locking a page no longer opens your other locked pages without the PIN.
  - What you write isn't lost when it can't be saved: Catalog keeps trying, and asks before you leave the page.
- **Import**
  - A pasted list keeps how far you got, like (S2E7).
  - AniList: a show that's also in one of your own lists there no longer comes in a season too far.
- **Franchises:** one opened for the first time, or after Clear, has all its titles. Many were missing until it was opened again.
- **Export**
  - The spreadsheet's Added column has the right day, and notes that start with a dash show in Excel.
  - Shared lists keep names like Monsters, Inc. whole.
- **Full backup:** has comments you wrote while offline, and lists friends sent you as a file.
- **Games:** the daily streak in Catasong and Freeze Frame is 0 once you've missed a day.
- **Continue Watching**
  - Mark as completed and View entry no longer go to another show whose name starts the same.
  - Marking a season as not watched no longer puts a show you never started there.
- **Home**
  - New films show up even when you've seen an older film of the same name.
  - Hide from friends can be undone from Home for every title. Names with a colon or a dash only offered to hide them again.
  - New episodes and "New ep in 3 days" no longer go missing for half a day when Catalog opens before the internet is connected.
- **More like this:** a remake isn't marked as watched because you've seen the original.
- **Player**
  - After a slow piece of video, a TV plays on by itself instead of stopping a second time.
  - Skip Intro works for anime that share a name with another series.
- **Friends**
  - Watched lately shows the episode for shows that share their name with another one.
  - A title hidden from friends stays hidden when you've renamed it.
  - Joining a friend in Watch together starts where they are, not a few seconds ahead.
  - Deleting a comment takes it off the other person's Home. Deleting your Online account takes your comments and game scores with it.
- **Phones:** on someone else's profile, the library no longer opens with the filter picked on the computer. Every button on a title's page is on the screen.
- **Sources**
  - Pluto TV, Plex, Tubi and Xumo Play: episodes are matched by their names. On some shows they were one off, or from another show of the same name.
  - Tubi: shows that ran for more than two years are found.
  - A source that didn't answer for a moment isn't remembered as not having a title.
- **Manga & Webtoons:** a series is Completed once you've read its last chapter, not whenever you finish one.
- **Other alphabets:** shows and films named in Arabic, Korean, Japanese or Russian letters no longer get mixed up with each other.

## 4.16.1 — 2026-12-14 — Your own lists, new sources and faster search

### New

- **Sources**
  - HydraHD: films and series from multiple providers.
  - YouTube: 90 whole series from Egypt, Syria, Pakistan and the Philippines (about 3,400 episodes), from Shoof Drama, HAR PAL GEO, HUM TV and GMA Network.
  - Library of Congress: 862 historic American films, most in 1080p. They can be downloaded too.
  - NFB: Canadian documentaries and animation. ARTE: European films, series and documentaries. All three play in Catalog's own player.
  - ARTE's and NFB's own subtitles are first in the Subtitles menu. ARTE's English ones turn on by themselves when the sound isn't in English.
- **Home:** Popular right now, the films and shows most people are watching this week. On the TV too.
- **Browse:** manga and webtoons are in Everything too, on the front page and in search. Point at one to add it or put it on Want to read, or right-click it, like films and shows.
- **Lists**
  - Make your own lists of films, shows, anime and manga on the Watch list page, in your own order, numbered if you like. Drag a poster to move it.
  - Pick titles from your library, what's popular now, or more like the last one you added. Search and press Enter to add the first one found.
  - Add to a list is on every title's page and in the right-click menus.
  - Send a list to friends, with a note. It pops up in the corner and stays on their Home. They always see it as it is now, and you can take it back.
  - Make a list public and friends see it on your profile and their Watch list page. Copy a friend's list to make it your own.
  - Lists stay in step between your computers, and are in the Full backup.

### Improved

- **Home**
  - The slideshow and the rows of new films and shows keep to titles people have heard of, best known first. They go back six to eight weeks instead of one.
  - New seasons of well-known shows are in too. Old films back in cinemas for a week aren't.
- **Search:** Browse finds films, shows, anime and manga together in about a third of a second, and no longer hangs for a second or two now and then.
- **Movy:** all of its servers are looked at, not just the first to answer. When another has a clearly better copy (sharper, or the whole film instead of a shorter one), Catalog moves to it and remembers it. Each server's copy is in Sources.
- **Episode dates:** shows that stream before they're on TV, like Dexter: Resurrection and Yellowjackets, show the day they're really out and can be played from then, two days sooner.
- **Internet:** when your line is full, what Catalog loads ahead makes room for calls, streams and games. What you're watching is never slowed.
- **Themes:** Personalization says when a theme's background is standing still, or hidden behind your own picture, and why.
- **Speed**
  - Home's rows are all there in about a third of a second when Catalog starts, instead of about four. The first start of a day takes about one.
  - The library shows its first covers several times faster, most of all on phones, and loads the rest as you scroll.
  - Browse, Settings, search and the TV's Home open faster, most of all with a big library.
  - Catalog uses far less of the processor while Browse or a game is just sitting open.
  - Live TV and replays are only looked up ahead while someone is using Catalog.
  - Catalog takes up about 30% less space once installed.
- **Games**
  - The top 3 on each game says it's global, and shows you with a You tag when you're in it. A new record counts right away.
  - The Games page says Global leaderboard.
  - Catasong's background follows the genre's colors.
- **Library:** search finds titles however you type them: "pokemon" finds Pokémon, "wall e" finds WALL·E, "spiderman" finds Spider-Man.
- **Full backup:** now has the other profiles and their lists, watch progress, manga, saved games and watch list ticks too.
- **Title logos:** black or very dark ones are shown in white, or with a light edge, so they can be read. Light ones get the same help on light themes.
- **Player:** the Sources list groups copies by language, like English audio and French audio, instead of "Streams".
- **Manga & Webtoons:** auto-scroll goes by your own time, from 2 to 90 seconds a page (or a screen, in long strip), with − and + on screen while it runs. It starts slower than before.
- **Browse:** results stay where they are while you search, with a thin moving line above them instead of a box that pushed everything down.
- **Friends:** Friends watched lately starts with medium posters.
- **Watch together:** clearer wording on the Friends page.

### Fixed

- **Title pages**
  - More like this is back under films and shows, on the TV and Roku too.
  - Clicking a source under a title opens that title on the source's website again, and so does Open on in its right-click menu.
  - Right-clicking a source opens only its own menu, not the backdrop's as well.
- **Home:** the notice about the TMDB key is no longer cut off at the bottom.
- **Player:** a film no longer starts on a source its page says doesn't have it.
- **YouTube:** videos play in the best quality YouTube has, up to 1080p. Some were stuck at 144p when the internet was busy as they started.
- **Manga & Webtoons:** the side arrows no longer sit on top of wide pages.
- **Sources:** 7Movies or Movy failing to answer is no longer taken as not having the title for hours; it's asked again after ten minutes.
- **Home:** the Manga & Webtoons row shows every name as text, instead of a logo for some.
- **Themes:** moving backgrounds move on computers with Windows' animation effects turned off. Less movement, in Personalization, still stops them.
- **Themes:** in the inside-joke mode, all theme previews show the same text as the top-left logo.
- **Loading:** spinners turn on those computers too, instead of looking stuck.
- **Games:** the moving backgrounds show in all three games, not just on the Games page.
- **Right-click menus:** Play episode, View details and Open a person's page no longer drop you on Home a second later when the page was still loading, and open faster.
- **Episodes**
  - One Piece, Naruto, Naruto Shippuden and Hunter x Hunter have all their episodes without Showbox. They stopped after the first seasons.
  - Friends and Doctor Who (2005) open again without Showbox.
  - Aftershows and behind-the-scenes extras no longer sit between a show's episodes, as in The Expanse season 6. They're in Specials.
  - Episode names no longer slip a few episodes in some shows.
  - Anime whose seasons Showbox splits its own way, like Attack on Titan and The Apothecary Diaries, have the other sources' copies again.
  - Internet Archive copies are only ever of the show itself.
  - OVAs and specials keep their Specials tab. Ones with nothing to play say Not available.
- **Player**
  - Wide films say 1080p, not 800p: the picture is full 1080p without its black bars. A copy with only one resolution shows it.
  - The Mbps of a copy no longer comes from a film's dark opening, which made sharp copies look weak.
  - Switching to another copy stops the one before from downloading on.
  - A show's films in the episode list play again, instead of opening the search page.
- **Library**
  - Sorting by My rating, Most rewatched, Recently finished, IMDb, Rotten Tomatoes, Metacritic, Box office and Longest puts titles in the right order again.
  - The Manga tab follows the sort you picked.
- **Manga**
  - Chapters a site has cut into pieces (2.1, 2.2, 2.3) are listed once, and numbers like 24.300000000000004 are gone. The site with the most whole chapters is picked first.
  - New chapters on Home go by the reading sites' own lists, so they're real and on time.
  - A series shows once, and a status you change stays changed.
  - The library says Want to read, not Want to watch.
- **Specials:** a film you finished keeps its watched tick.
- **Profiles**
  - Deleting a profile clears everything of theirs, so Catalog stops looking for their new episodes.
  - Titles added by an import no longer count as watched that day in your profile's months.
- **Languages**
  - Names and descriptions are left alone: no more "House de the Dragon" or half-translated descriptions.
  - Lines with people's or sources' names in them read properly in every language.
  - More counts, dates and messages are translated, and the Roku says why something can't play in your language.
  - Arabic: English titles and descriptions keep their word order, and the library's count tiles no longer overlap.
- **Reviews and bios:** no more stray stars, underscores and tags in the text, or rows of link names in people's bios.
- **Export:** files made in the evening have today's date in their name, not tomorrow's.
- **What's New:** each line starts with a capital letter.

## 4.16.0 — 2026-12-12 — Languages, Catalog themes, manga in Add and reading progress

### New

- **Languages:** Catalog in Spanish, French, German, Portuguese, Italian, Hindi, Japanese, Korean, Chinese, Arabic, Russian or Filipino, picked per profile in Settings → Language.
- **Languages:** dubbed copies and audio tracks in your language come first and play by default, and its subtitles come first too.
- **Languages:** subtitles can turn on by themselves when a film isn't in your language, with English ones when there are none in it.
- **Languages:** title pages show the name and description in your language, and dates and times are written your language's way.
- **Languages:** the Roku app follows the profile's language too, and the Fire TV's connect screen follows the TV's.
- **Catalog themes:** Synthwave, Arcade, Noir, Blueprint, Ember, Sakura and Tactical, each with its own colors, letters, corners, logo and app icon.
- **Catalog themes:** each has a moving background: a full moon behind swaying cherry branches with falling petals for Sakura, light through blinds for Noir, a sunset grid for Synthwave, a pixel night for Arcade, a drafting sheet for Blueprint, rising sparks for Ember.
- **Background:** a video can be the moving background behind the pages (GIFs move too).
- **Personalization:** Preview shows a theme's background, or your own, on the whole window.
- **Games:** each game has its own moving background; right-click the page to stop it.
- **Logo:** Cat ears, in the dot's color.
- **Add:** manga, manhwa and manhua show up when adding, with Reading, Completed, Want to read and the other statuses.
- **Profiles**
  - Background tab in Edit profile: pick what sits behind your name (Blur, Glass, Dark, Solid, Color tint, Outline or nothing) and its shape.
  - A picture behind your whole profile, with darkening, blur and its position, like the background in Settings.
  - iPod look for theme songs: turn the click wheel for the volume.
  - Pick the theme song player's color.
  - Right-click a theme song player to play or stop it, turn off songs playing by themselves, or open it on YouTube.
  - Reset to default puts a moved theme song player back beside your name.
- **Themes:** each theme brings its own logo and app icon, picked for you in Logo and App icon.
- **App icon**
  - Make your own icon: shape, two colors, fill, ring, a symbol or letter in the middle, cat ears or other things on top, and extras like shine, sparkles and a badge.
  - Use any Catalog theme's icon, whichever theme is on.
  - Make your own shows a new random icon every couple of seconds until you pick it.
- **Profiles:** Let friends try my look, in Settings → Online and Edit profile, turns off Try their look for your profile.
- **First start:** pick Catalog's language on the welcome page.
- **Manga & Webtoons**
  - Add to library on a series page has the same status choices as shows and anime.
  - Setting a series to Completed marks every chapter read.
  - Read up to: pick a chapter and it and every chapter before it are marked read. Right-click a chapter to do the same.

- **Friends**
  - Pick whose titles Friends watched lately shows: one person, a few, or everyone.
  - Small, Medium or Large posters there.

### Improved

- **PIN lock:** a new look, with number keys and a slow wall of what's popular behind it.
- **First start:** a new welcome page with the setup as three steps.
- **Who's watching:** big profile tiles that say what each person watched last.
- **Page not found:** a clearer page with a search box and a way home.
- **Add by hand:** a new look: drop or paste a poster, round pickers, status, rating and dates in one card.
- **TV and phones:** a card for each device, the TV's address and code up top, and set-up steps as numbered tiles.
- **Languages:** every screen is translated, not only the most used ones.
- **Add:** a new look, with kind filters and one Add button that picks where it goes and its status.
- **Personalization:** themes get the whole width, and every set of choices sits in even rows.
- **Profiles:** the theme song volume shows its percentage while you change it.
- **Shows and anime:** setting the episode you're on marks every episode before it watched.
- **Home:** release days say "6 days ago" or "In 3 days" instead of a weekday that could mean last week or next.
- **Profiles:** Watched lately says when each title was watched.
- **Profiles:** turn off theme songs playing when a profile opens from the ⋯ menu on any profile, or Settings → Online.
- **Player:** your audio language (or English) comes first in the Audio and Subtitles lists.
- **Live TV:** the replays list is only kept in memory while replays are being looked at, so Catalog uses less memory the rest of the time.
- **Languages:** changing the language happens at once, without the page loading again.
- **Languages:** Filipino has its own words for the menus, settings and player instead of English ones.
- **Player:** Credits opens at once, with the cast already fetched while you watch.
- **Title pages:** open sooner; IMDb and Rotten Tomatoes scores and the title in your language fill in once they arrive.
- **Watch lists:** series split in two on TMDB are one list: The Hunger Games has its prequels, Alien has Prometheus and Romulus, Rocky has Creed, and The Conjuring, Despicable Me, Harry Potter, The Lord of the Rings and Shrek have their spin-offs.

### Fixed

- **Friends:** manga your friends read shows in Friends watched lately and on their profiles, once they have this version too.
- **Manga & Webtoons:** chapters you read stay marked when the series is opened from a friend's card or another page.
- **Pages:** opening Catalog's pages many times in a browser no longer leaves one loading forever.
- **Manga & Webtoons:** Remove from Continue reading only takes it off that row; it no longer removes the series and its read chapters from your library.
- **Manga & Webtoons:** series set to On hold, Dropped, Completed or Want to read leave Continue reading, and come back when you read them again.
- **Player:** if the player's page runs out of memory, it comes back by itself where it was instead of staying blank.
- **Library:** a title's backdrop no longer shows through the sidebar or makes the page scroll sideways.
- **Profiles:** friends' names with a "k" in them, like "Alt Rock 2004", are no longer hidden as "***" on leaderboards and in comments.
- **Updates:** Move to just my account finishes after Catalog closes.
- **App icon:** Refresh icon now changes the icon on the Windows taskbar, which blinks for a moment.
- **Friends:** every friend's card is the same size, even when someone is watching something with a long title.
- **Catalog themes:** the artwork on Home and title pages fades into the moving background without a hard edge.
- **App icon:** going back to a regular theme puts the pink icon back on the taskbar instead of keeping the theme's.
- **Anime:** one slow answer from AnimeSuge, Aniwave, HiAnime or KickAssAnime no longer hides it for 10 minutes as if it had refused.
- **Profiles:** changing a theme song's volume no longer restarts the song.
- **Profiles:** theme songs are quieter in the lower half of the volume slider.
- **Player:** Skip Credits shows on films whose credits run longer than 10 minutes or end on studio logos, like The Hunger Games: Mockingjay Part 1.
- **Home:** on phones and narrow windows, Home has its Browse, Settings, Add and My profile buttons again.
- **Title pages:** no longer scroll sideways a little in some window sizes.
- **TV:** Manga & Webtoons no longer shows a broken picture at the top.
- **TV:** the library fills the width of the screen.
- **Live TV:** golf events no longer say "Golf · Golf".
- **Games:** the leaderboard no longer shows empty boxes when there are no scores yet.
- **Add:** says Favorite, not Favourite.
- **Settings:** the Updates page is headed Updates.
- **Settings:** on phones, theme names in Personalization and the choices in Playback are no longer cut off.
- **Player:** moving the mouse anywhere over the picture brings the controls back, even with something over the video.
- **Player:** the next episode of a show that only Movy has no longer gives up after 12 seconds.
- **Anime:** KickAssAnime's films play (they were never found), and anime films named differently on AniPM, AnimeSuge and KickAssAnime are found.

## 4.15.0 — 2026-12-10 — Manga & Webtoons, comments and profile theme songs

### New

- **Manga & Webtoons**
  - Browse, search and read manga and webtoons from Weeb Central, MangaDot, Toonkotsu and Atsumaru, and switch between them.
  - Filter by genre, tag, type, status and year, including or leaving out tags.
  - Series pages list every chapter with English titles, plus details, related series and a Watch anime button.
  - The reader has single page, double page and long strip, right to left, zoom, auto-scroll, a warm filter and your own click and key controls.
  - Download chapters, or keep them on your phone to read offline.
  - Continue reading and a Manga & Webtoons row on Home, and your reading list in Library.
  - Friends see what you're reading.
  - On TVs, browse and read with the remote; new chapters show in Updates.
  - Anime pages have a Read manga button when the manga is available.
- **Comments:** every title has comments with replies, upvotes and spoiler tags, plus reviews from around the web.
- **Recommend:** send a title to a friend with a note; it shows on their Home.
- **Profiles**
  - Theme songs: pick a song from YouTube to play when friends open your profile, with six player looks to choose from.
  - Drag the player anywhere on your header and pick where the song starts.
  - Friends' songs are kept on your computer so they start at once; turn this off in Settings → Library → Storage.
  - A new header with banner fade, size and position, and a color that can fill the whole header.
  - Edit profile shows your profile on top and the editor in tabs underneath.
  - Stats as tiles with each one's share, your average rating, how much you watched in each of the last 12 months, your top genre and favorite decade.
  - Highest rated and Watched lately in rows with Show more.
- **Friends**
  - Try their look: preview a friend's theme across Catalog, with their background picture and logo. Keep this look copies those too.
  - Hide from friends: right-click any title to keep it out of what friends see.
- **Games:** top 3 for every game across all Catalog players.
- **Live TV**
  - The schedule opens with tonight at a glance: the best game on now, and what else is on and coming up.
  - New full games from the official sports channels show up in Replays by themselves, sorted by sport.
- **App icon:** three Cat ears icons, and a Refresh icon button for when Windows still shows the old one.
- **Notes:** drag notes to put them in your own order.
- **Settings:** Reset everything to default in Personalization.

### Improved

- **Browse**
  - Opens on Trending in every tab, and Everything mixes films, shows and anime.
  - Include or leave out genres on Films, TV Series and Anime.
  - Actors: sort, role and language filters, bigger photos and endless scrolling.
  - Pick a heading style in Settings → Personalization, or right-click a heading.
  - Random can leave out what's in your library.
- **Actor pages:** main roles come first, with a bigger photo.
- **Player**
  - IMAX copies are picked first and marked in the source picker.
  - Anime films are found on more sites.
  - Watch together stays in step by speeding up or slowing down slightly instead of jumping.
  - Starts faster after pressing Watch.
  - Source buttons under a title open that title on the source's site.
- **Live TV:** Replays is the second tab, with cleaner tabs and filters.
- **Catasong:** many more genres to pick from, and Rap and Pop use US hits.
- **Freeze Frame:** search forgives typos and missing spaces.
- **Whispers:** the corner button is hidden by default; press Enter to open whispers.
- **Watch together:** joining a friend's room is on by default.
- **Sidebar:** Films, TV Series and Anime appear once they have something in them.
- **App icon:** a new icon shows on the desktop, Start menu and taskbar right away.
- **Notes:** pinned, locked, version history, Recently deleted and the editor buttons use Catalog's own icons instead of emoji.

### Fixed

- **Rive:** finds many more films and shows, and starts faster.
- **Episodes:** Demon Slayer's seasons and episode names are in the right order, and anime films sit in the right place.
- **Subtitles:** tracks for a different episode or arc are hidden.
- **Player**
  - An episode no longer goes back to the start after jumping ahead.
  - Skipping ahead no longer stalls.
  - Making-of and behind-the-scenes videos no longer match the real film.
- **YouTube:** no more "Something went wrong" a minute into videos, or a blank Home.
- **Live TV:** Free TV loads when Pluto is slow.
- **App icon:** no longer turns blank in Windows after a restart.
- **Checkboxes:** no longer shrink to a thin line.

## 4.14.0 — 2026-12-08 — New Home and title pages, more anime sources and player preferences

### New

- **Sources**
  - Vixsrc added for films and shows.
  - AniPM and AnimeSuge added for anime shows and films, sub and dub.
  - HiAnime and KickAssAnime now play anime films too.
- **Home**
  - The banner slideshow fills the window with sharp artwork and official title logos.
  - Right-click the banner to choose what it shows, its size, logos or plain titles, or to hide a title.
- **Title pages**
  - Films, shows and library entries open with full-width artwork and title logos, on the computer and on TVs.
  - Right-click the artwork to change its size.
- **Anime:** OVAs, specials and films show in the Specials tab and in watch order in the episode list, where you can mark them watched.
- **Cast:** anime cast has a Sub / Dub switch, and the player's Credits show the English dub cast when you watch a dub.
- **Player preferences:** Settings → Playback sets default anime audio, quality, captions, framing, autoplay, skipping and subtitle syncing.
- **Profiles:** set your name shimmer's speed and your banner's size.
- **Browse:** a search with only a few results shows a More like row underneath.
- **Library:** title pages show your Started and Finished dates, and switching to Watching fills in the start date.

### Improved

- **Look:** checkboxes, sliders and dropdowns match Catalog's look everywhere and show up on Discord streams.
- **Browse:** a cleaner heading and tabs.
- **Player**
  - Sources are grouped by audio and sorted by quality.
  - A short notice offers Switch source when a file shows visual glitches.
  - Subtitle timing notices go away sooner.
  - Starts more smoothly on slow connections.
- **Showbox:** real digital and Blu-ray copies are picked ahead of cam copies.
- **Speed:** title pages and Settings open straight away, and moving between pages no longer freezes for a few seconds.
- **Settings:** tabbed pages remember the tab you were on.
- **Sidebar:** its menu button shows or hides sections in one click.
- **Friends:** Watched lately shows binges like S1E1–E4, and a small + asks a friend's friend to be friends.
- **Cast:** actors with no photo show colored initials, and actor pages show sharper anime pictures and longer bios.
- **Updates:** Catalog closes in a couple of seconds to install an update, instead of about 30.

### Fixed

- **Showbox:** its security check passes on its own again, with Pass check and Try again buttons if it doesn't.
- **Aniwave:** hidden while its site is down.
- **Browse:** Anime sorted by Most popular shows the full list, not about 30.
- **Home:** new anime episodes show the right season and episode number.
- **Episodes**
  - Upcoming episodes show again for anime that TMDB lists as one season.
  - Long-running shows no longer list films in the wrong place.
- **Player**
  - Episode names show straight away on multi-season anime.
  - Pausing while a video loads keeps it paused.
  - Audio labelled Unknown no longer causes an unwanted copy switch.
  - Picking Showbox yourself is no longer overridden by a low-quality answer.
- **Popout player:** the loading circle no longer gets stuck.
- **Cast:** the English dub cast no longer gets stuck loading.
- **Actor pages:** long filmographies no longer stop at Loading more.
- **Back button:** no longer hidden behind title artwork or left floating on Home.

## 4.13.0 — 2026-12-07 — Top bar navigation, redesigned settings, faster source lookups and in-game friend bests

### New

- **Navigation:** with the sidebar off, a top bar now shows on every page with all your sections, + Add and your profile.
- **Navigation:** right-click Home or All in the sidebar or top bar to set your start page, switch layouts or open Personalization.
- **Games:** Catasong, Guess the Anime and Freeze Frame show your top friend's score for the mode you're playing, beside your own.
- **Discord:** a new option in Settings → Playback hides your activity while you play Catalog's games.
- **Right-click menus:** right-click the chat button to hide it, or a Settings menu item to jump to any of its tabs or copy its link.
- **Internet Archive:** many more films, shows and anime are found there, including Spider-Man (1967) and The Amazing Spider-Man (1977).

### Improved

- **Settings**
  - Opens and switches tabs instantly, with no "Loading…" flash.
  - Every page has a cleaner look: bordered cards, sliding switches and clearer tab bars.
  - Wide layout packs cards into two columns without gaps.
- **Personalization**
  - Color is at the top, and sections are grouped more clearly.
  - Start page picks save straight away, Layout cards are roomier and font menus preview each font.
- **Sidebar:** dragging a section shows the same placement bar as Library tabs.
- **Home:** banner pictures fill the full width with no dark wall or heavy blur.
- **Search:** a year in the search (like "spiderman 1967") now finds that year's title first.
- **Games:** Daily mode starts on Type it, and Endless always lets you switch back to Type it.
- **Sources:** Vidfast, Rive and Movy are looked up at the same time and answer much faster.
- **Live TV:** opens straight away, with channels, scores and replays loaded in the background.
- **Showbox:** its security check is passed in the background, so opening a title no longer waits on it.

### Fixed

- **What's new:** topic names in older notes no longer run into the text.
- **Player:** Sources on multi-part Internet Archive episodes no longer crashes the player.
- **Pluto TV:** channels have sound again, no longer stall after 20 seconds and are no longer far behind live.
- **YouTube:** the home feed no longer opens blank.
- **Linux:** Catalog shows its own icon (or your chosen app icon) instead of a blank one.
- **Moving data to another drive:** can no longer lose settings or library entries.

## 4.12.0 — 2026-12-07 — Settings search, more live sports and a quicker Guess the Anime

### New

- **Settings:** has a search box: type a word to find any setting, and pick a result to jump straight to it.
- **Settings:** the menu is just the page names, without a description under each.
- **Live TV:** two more live sports sources (cdnlivetv and TheTVApp) add channels DaddyLive doesn't have. When multiple sources carry the same game, their channels are merged so you can swap between them.
- **Sources:** Rive added as another source for films and shows — more copies to pick from.
- **Online:** a new computer joins your account with only the code from your other computer: no join code and no second account. Keeping the library in step is offered straight away.
- **Browse:** Filter → Show 18+ adds ecchi and other 18+ anime to Browse. Off unless turned on; search always finds them.
- **Guess the Anime:** has a secret in Endless, once per streak.
- **Personalization:** pick the fonts for headings and text, the text size, how round corners are, and the poster size.
- **Personalization:** four more themes: Midnight, Forest, Grape and Sepia.
- **Personalization:** a Less movement switch turns off animations and sliding.
- **Home:** right-click a section's heading to hide it, or choose the sections in Personalization.
- **Library:** right-click a card at the top to hide it, or choose the cards in Personalization.
- **Anime films:** are in their show's Specials tab, on the computer and the TV. Browse lists them there instead of beside the show (Browse → Filter to turn that off); search still finds each one.

### Improved

- **Updates:** Catalog says it’s updating, and that it will open again by itself in about 15 seconds, before it closes to install.
- **Guess the Anime:** the day’s song is downloaded once, when Games opens, and kept, so Daily plays at once every time that day. Songs played lately start at once too.
- **Showbox:** on busy evenings, the part of the video it’s waiting for comes in several pieces at once, so starts, jumps and stops to load are quicker. TVs get it through the computer.
- **Mini player:** opens much faster on Showbox: it starts from what the big player just loaded, at the same quality.
- **Guess the Anime**
  - The next song is ready the moment you press Next.
  - A song that’s slow to come is asked for again and waited for, instead of skipping through new songs and saying it didn’t load.
  - Easy starts with the 200 best-known anime instead of 150, and reaches further the longer the streak: 450 by a streak of 200.
  - Every season of a show counts as one anime, so a show doesn’t come back in the same streak.
  - The score shows only when typing: 3 points for the first guess, 2 for the second, 1 for the third.
- **Home:** banners show most of the picture instead of zooming into its middle, with no blur beside it.
- **Library:** hiding a tab in the sidebar no longer hides its card at the top.
- **Browse:** anime's Trending now starts with what's trending this week, ahead of long-running shows like Detective Conan.
- **Daily games:** Guess the Anime goes through all of the 200 best-known anime before any comes back, then adds the next 50 at a time.
- **Daily games:** Catasong and Freeze Frame never repeat a day's answer either, starting from the best known.
- **Episodes:** a show's Specials tab is now Specials and Movies, with its films and specials in one row.
- **Episodes:** when two series share a name, like Doraemon (1979) and Doraemon (2005), each lists only the films from its own years.
- **Downloads:** with nothing downloaded, suggests what you're watching and your Want to watch, each with its own Download.
- **Settings:** the Sources list includes Rive, AnimeTosho, Kitsunekko, cdnlivetv and TheTVApp, and no longer shows title counts.

### Fixed

- **Sources:** Pluto TV, Plex and Tubi no longer offer a different film with the same name when they don’t list a year.
- **Tubi:** films Tubi lists with a label in the name, like “(Dubbed)” or “(In Color)”, are found again.
- **Player:** a 4K file in HDR or Dolby Vision no longer comes before a plain 1080p file. Its picture could tear up.
- **Watching along:** a TV following someone no longer skips intros by itself only to be pulled back, and no longer jumps ahead to catch up while it’s still loading.
- **Guess the Anime and Catasong:** once the four choices have been shown for a song, it can’t be switched to typing for that song.
- **Guess the Anime:** the night city no longer starts over with each new song.
- **Episodes:** the Specials tab on a show's page opens again, on the computer and the TV.
- **Episodes:** specials show their own names, and no longer borrow pictures and lengths from season 1.
- **Updates:** closing Catalog to install an update no longer shows a "JavaScript error occurred in the main process" box.
- **Player:** an HDR or Dolby Vision copy whose picture stops while the sound plays switches to a plain copy.
- **Player:** a video that reloads by itself mid-episode carries on where it was instead of starting over.
- **Browse:** no longer stops with a page error when the same title comes up twice.
- **Player:** a Showbox file called 1080p that only plays at 720p is passed over for another 1080p file, and remembered for a week.
- **Game controllers:** a stick resting slightly off center no longer skips the video back by itself, and devices that aren't standard controllers are ignored.
- **More like this:** no longer suggests unrelated anime only because both came from comics or manga, or anything ecchi beside a title that isn’t. An anime whose suggestions came while AniList was busy gets AniList’s own an hour later instead of a month.
- **Showbox:** when Showbox’s security check blocks a title, Catalog retries automatically up to three times instead of stopping with a message you can’t act on.

## 4.11.1 — 2026-12-05 — New game looks, Discord activity and a choice of drive

### New

- **Games**
  - Freeze Frame has a Projection Room look, Catasong an Airwaves console and Guess the Anime a Midnight Broadcast look. All three fit phone screens and open from the Fire TV Games menu.
  - Guess the Anime has a Daily with its own streak leaderboard.
  - Each game links to the other two from a row that stays in the same place.
- **Discord activity:** (computer) turn it on in Settings → Playback to show what you're watching, Live TV or the game you're playing. Titles and artwork can be hidden.
- **Windows storage:** choose where to install Catalog in Setup, and move your Catalog data and caches to another drive in Settings → Library → Your files. The original files stay until the new copy is checked.
- **Notes:** switch between tiles and full-width list rows. The view is remembered on each device.

### Improved

- **Catasong**
  - Opens on All, with Pop beside All, Rap and Rock in the Daily lineup.
  - A neon sign in each genre's color that pulses with the beat. Rap is violet.
  - A glow sweeps around the console with the music, and the clip progress bar is clearer.
- **Guess the Anime**
  - An animated pixel-art night city, larger posters, compact answers and livelier audio bars.
  - Opens in Daily, ready to play without a Start button.
- **Phonkdle:** flames and rising embers beside the title, with the Bloodlust badge.
- **Freeze Frame**
  - A larger picture, a film-strip frame picker, cinema-style buttons and collapsible guess history.
  - Opens in Easy Endless, ready to play. Previews start loading when Catalog opens.
  - Endless levels use the same popularity bands for both frame sources, and Hard starts sooner.
  - Search shows more matching titles, including franchise crossovers.
  - My movies keeps your own best and is no longer a leaderboard.
- **Games leaderboard:** shows the last scores and artwork straight away while new ones load. Friend records show avatars and name styles, start with two rows and have Show more.
- **Home:** banners fill the frame without the slow zoom, with sharper artwork and a gentler crop.
- **Notes:** a card grid with clearer previews, tags and dates, and a refreshed editor.
- **YouTube and Twitch:** the large launch buttons with logos are back.

### Fixed

- **Freeze Frame**
  - Endless keeps going after quick skips while the next film is still loading.
  - Blank, soft or near-uniform frames are replaced before a round is shown.
  - Suggestions leave out unrated, adult and crude titles.
  - Alternate cuts of the same film count as correct; unrelated remakes don't.
  - Keeps its own amber colors whatever Catalog's theme.
- **Games:** card titles no longer clip the bottoms of letters, and switching Catasong genres no longer shifts the page.
- **Windows updates:** manual updates use Catalog's progress window and a silent installer. Windows may still ask to approve a protected install. This takes effect when updating *from* this version.

## 4.11.0 — 2026-12-05 — Smarter game search, louder dialogue and Roku looks

### New

- **Player:** the Cast tab shows how old each actor was when the film or episode came out.
- **Roku:** Catalog can remember a Roku's developer password, and the Roku then updates to the newest Catalog app by itself when it opens Catalog. Tick "Remember it" when installing from Settings → TV and phones.
- **Roku:** Settings → Look lets you change the background, accent colour, text and poster sizes, and banner fade. Choose Same as the computer to use its theme and accent, including custom theme colours.
- **Freeze Frame:** wrong guesses can show Same director and Same studio alongside Same series.
- **Games:** recent friend high scores appear at the top of the leaderboard. Select a score to open its exact game and settings.

### Improved

- **Navigation:** Games, Friends, library tabs, Watch list and Browse open without waiting for artwork or unrelated lookups.
- **Updates:** stay in Catalog's own look until the new version opens, with a real progress bar, instead of switching to the Windows installer halfway.
- **Player:** a film or episode now ends where its closing credits start, when they're known, instead of at 95%. Leaving in the credits marks it watched, offers "Rate it" (even for a film added to your library as it ended), and no longer leaves it under Now playing.
- **Freeze Frame:** films you've already guessed this round no longer show up in the guess box.
- **Catasong:** the round and audio can load without waiting for the background album covers.
- **Catasong and Anisong:** guess searches show up to 12 suggestions, with close title matches first. Unavailable search is separate from no matches.

### Fixed

- **Endless games:** Freeze Frame keeps the current streak when loading the next round and counts each win once. Freeze Frame, Catasong and Anisong go through each profile’s available pool before repeating.
- **Subtitles:** auto-timing can follow larger jumps between different edits when it has enough dialogue on both sides. It no longer guesses a speed change from just a few minutes of a film or carries a fit into stretches it hasn't heard. Failed or short audio pieces are skipped and retried instead of counted as heard.
- **Subtitles:** Retime replaces an in-progress word-timing job so an older answer can't undo it. Timing by hand keeps a fixed offset, independent of auto-timing's speed, and remembers a manual 0 s when you resume.
- **Subtitles:** auto-timing applies a confident fit as soon as it covers the part you're watching, without waiting for the separate word check. A later fit can still improve it.
- **Roku:** captions use the updated timing when the listening changes and switch offsets at the right point in the video.
- **Freeze Frame:** the frame numbers under the picture are centered in their buttons again.
- **Freeze Frame:** frames no longer show as a broken picture. A round's six frames are downloaded before it starts, and a frame that still doesn't load is tried again, then offers Retry.
- **Freeze Frame:** title search ranks close matches first, handles punctuation and release years, and distinguishes an unavailable search from no matches. Same-series hints no longer wait for Film Grab.
- **Freeze Frame:** new rounds start with subtler shots and save more obvious clues for later, even on Easy. The frames are still real shots from the film, not posters or promotional images.
- **Freeze Frame:** franchise searches can find films whose titles leave out the series name. The answer shows the collection and uses a matching alternate title from TMDB when available.
- **Freeze Frame:** finds titles with or without a leading article, such as “Avengers” for “The Avengers”.
- **Freeze Frame:** recognizes short collection searches like “Bond” and “007”, including “007 Spectre”, and puts the series first in the answer details.
- **Freeze Frame:** keeps matching series films in search, puts widely seen films ahead of obscure tie-ins, and leaves unreleased titles out.
- **Freeze Frame:** Hard draws from Movie Screencaps as well as Film Grab, bringing in films outside the most-voted lists. My movies can also use the extra frame source.
- **Player volume:** 100% leaves the audio unchanged. Higher settings bring up dialogue more without letting loud peaks clip. When a direct movie or episode file won't let the browser access its audio, Catalog retries through its own server so volume boost can still work.
- **Catasong and Anisong:** repeated guess inputs no longer submit overlapping guesses. Clearing or dismissing the Catasong guess box discards older results, and Anisong search matches accented names even when typed without accents.
- **Updates:** installing an update no longer shows a "JavaScript error occurred in the main process" box as Catalog closes.

## 4.10.1 — 2026-12-04 — Games in the sidebar, Freeze Frame and every Marvel title

### New

- **Games:** in the sidebar holds all three games: Catasong, Anisong and Freeze Frame.
- **Freeze Frame:** shows six real frames from one film, and each wrong guess or skip shows another. Play the day's film or Endless at Easy, Normal, Hard or My movies. A film from the same series shows yellow.
- **Games leaderboard:** shows your best streak next to your friends'. Each game, level and genre has its own board, with multiple choice and typed answers kept apart.

### Improved

- **Games:** every streak starts again from zero, because multiple choice used to be almost impossible to lose. Days played and won are kept. Each profile now has its own streaks, and a round answered the other way starts a new streak.
- **Sources:** with "Solve Cloudflare checks automatically" off (Settings → Playback), Showbox's check is no longer solved for you. A title page on the computer shows "Pass Showbox's check" so you can pass it yourself.
- **Anisong:** (the new name for Guess the Anime)
  - Switching between Both, Openings and Endings plays straight away; each kind has a song ready ahead of time.
  - Every difficulty gets its first songs ready in the background, and the slider changes level only when you let go.
  - Multiple-choice answers show full-size posters.
  - Anime names no longer show season numbers such as "One Punch Man 3" or "Second Season".
  - After a round, any of the four choices opens its anime's page. Click it, or right-click for the menu.
- **Watch lists**
  - Ultimate Marvel now includes all Marvel films and shows, including Blade, Ghost Rider, Man-Thing, Big Hero 6, the 1970s–90s films, the animated films and the animated series.
  - Specials such as Werewolf by Night and the Guardians of the Galaxy Holiday Special appear in the list without turning on Show extras.
- **Player:** Credits → Music lists a film's soundtrack songs when no song-by-scene list exists.
- **Mini player:** opens right away showing the current picture while the video gets ready.
- **Add:** search shows what's already in your library, with +1 rewatch (or Mark watched) instead of Add.
- **Auto-timing:** starts with the first line of dialogue, so a film's quiet opening minutes no longer hold it up.
- **Sources:** Showbox's Cloudflare security check is solved automatically in the background. No button to press — it works on phones and TVs too. Title pages also get Showbox's film link ready, so Watch starts right away.
- **TV:** Movies, TV Shows and Anime are one Browse entry in the menu, with the three along the top of its screen.

### Fixed

- **Showbox:** searches use its new address.
- **Showbox:** no longer takes a minute or more to load because each lookup was timing out waiting for the auto-solver.
- **Showbox:** after its security check is passed, Watch finds Showbox's copy again for titles you haven't watched before. The title page could show Showbox while the player didn't.
- **Showbox:** the security check window no longer closes by itself before the check is done, which made Pass ask again and again.
- **Showbox:** loads in a few seconds on the title you open, instead of waiting behind every title your mouse passed over on the way.
- **Notes:** pictures can be copied into other apps: right-click a picture → Copy image, or click it and press Ctrl+C.
- **Title pages:** when YouTube won't play a trailer inside Catalog ("This video is unavailable"), the next trailer is shown instead, and the trailer box hides if none will play.
- **Desktop:** loading spinners and bars no longer freeze while Catalog isn't the window in front. Only background decoration pauses.
- **Title pages:** no longer keep re-checking sources over and over for something no source has.
- **Player:** when a second copy is also missing the same part, the player tries the remaining copies instead of going back to the first.
- **Anisong:** no longer stops with a page error when a round prepared long before is played.
- **Anisong:** a wrong multiple-choice pick ends the round and the streak.
- **Library:** on phones, Add is the same size as the section buttons beside it instead of a full-width bar.
- **Home:** Continue Watching cards no longer say "This title is unavailable" for films, and they resume shows at the right episode.
- **Auto-timing:** "Timing subtitles to the video" hides while paused, and no longer comes back after each pause or shows during a quiet opening.
- **Mini player:** returning to the full player from the end credits keeps your place instead of starting over.

## 4.10.0 — 2026-12-03 — Easier downloads and better playback

### New

- **Player:** has a Credits panel with Cast and Music. When a film or episode has scene timestamps, select one to jump there.
- **Settings:** shows movie, show and live channel counts where a source provides a usable index.
- **Owner settings:** shows how many Catalog installations used Online in the last 24 hours and seven days, and breaks down Online server requests by feature.
- **Online:** shows recent library status and rating conflicts and which value was kept.
- **GitHub releases:** have download buttons for Windows, macOS and Linux.

### Improved

- **Home:** puts Browse, Settings, Add and My profile in compact shortcuts without pushing Continue Watching down. Browse is highlighted; Add stays secondary on Home and in Library.
- **Page actions:** now use Home’s rounded buttons across Library, Browse, Live TV, Twitch, YouTube, Downloads, title pages, Friends, Watch lists and Notes.
- **Library:** removes the top-right three-dot menu. To hide, show, or reorder section shortcuts, go to Settings → Personalization → Layout.
- **Library:** watched totals link to the library and their categories.
- **Continue Watching:** starts independent episode lookups while Showbox lists its files, without changing playback priority or episode numbering.
- **Continue Watching:** can start a verified Showbox copy while the rest of the episode and source list loads, including an up-next episode that hasn't been played yet.
- **Player:** shows which video sources are still loading and can switch to a sharper copy once the audio language, duration and buffer checks pass. Otherwise it suggests the copy in Files.
- **Player:** keeps Music credits inside the player and can show the opening and ending themes for anime episodes without scene music.
- **Player:** wraps the full stream details and filename in Settings.
- **Title pages:** start checking slow movie links before you press Watch.
- **Subtitles:** look for English dub captions automatically and give more complete movie tracks (including unmarked song lyrics) a better chance of appearing first. The timing matcher scores possible offsets faster after the audio has been analyzed.
- **Settings → Sources:** opens provider websites and labels which totals come from an index or are unavailable.
- **Free movies:** can find more full Internet Archive copies of public-domain films, even when the upload omits a rights label. YouTube discovery is available where configured, and two full movies from FilmRise’s official channel are included.
- **Official YouTube:** adds 161 more full films and 57 TV episodes from FilmRise, Shout! Studios and Kino Lorber. Availability may vary by region.
- **Internet Archive:** adds reviewed full-film copies of His Girl Friday (1940) and Suddenly (1954).
- **Internet Archive:** can now recognize public-domain uploads that append cast or director credits to the exact film title and year.
- **Live TV → Free TV (Pluto):** shows more channels as you scroll or move focus near the end of the list. The Show more channels button still works.
- **Online:** makes fewer background requests while Catalog is idle or receiving live updates.
- **Catasong:** shows cover art, makes each multiple-choice pick count, and offers a shorter genre list with Video Game Music and curated 2010s Pop and Phonk.
- **Guess the Anime:** shows cover art without season labels, limits Niche to anime with fewer than 10,000 AniList members, and skips recently failed audio when alternatives are available.
- **Twitch:** blocks known ad and tracking requests in its desktop session and remembers whether it should open inside Catalog or in its own window. Ads stitched into the live stream may still pause viewing.
- **Windows updates:** show restart and installer progress and distinguish an unreported download, a full-download retry, and verification. Your Catalog shortcuts can keep their icon while the installer replaces the app.

### Fixed

- **Navigation:** highlights Browse, Live TV, Twitch, YouTube and other section links on desktop hover, just like the Library links.
- **Online:** separates **Go offline** (pause without losing your account) from **Delete account** (permanently remove your Online account after typing DELETE; your local library stays). You can still sign in with an existing recovery or link code.
- **Online:** keeps your privacy choices when you turn on auto-join from a Watch Along invitation.
- **TV:** a profile connected to your computer with a code now gets that computer's library and Continue Watching straight away.
- **TV Library:** sends less data when loading the grid. Posters, episode badges, filters and remote menus work as before.
- **Continue Watching:** remembers the release you watched and can recover older links when the saved copy or poster identifies it.
- **Continue Watching:** checks for an exact episode’s Vidfast copy even when the title has no other listed streams. Resume no longer warms a different episode when the saved episode is missing.
- **Player:** falls back to the series cast if episode cast is unavailable and keeps the main window available if the pop-out cannot start.
- **Player:** keeps the correct release and profile when you return to playback. Native iPhone and iPad captions reuse one track when you change subtitles or timing.
- **Player:** makes song titles easier to read in Credits → Music and highlights the current song on desktop, phones and TV.
- **Player:** matches more anime sources to the right episode when services number seasons differently.
- **Subtitles:** look across more anime releases for dub captions and reject AnimeTosho tracks that lack dub audio in the release, are unusually short compared with the translation, or appear to come from a different show.
- **Live TV:** tries the next DaddyLive server instead of skipping it when a channel fails to load.
- **Live TV:** refreshes Pluto's guide while it's open and offers Retry if the guide can't load.
- **Tubi:** looks for non-DRM movies and shows on Catalog servers used by phones and TVs.
- **Settings:** uses lighter source checks so YouTube no longer shows “Not reachable” just because its homepage sends oversized headers.
- **Browse:** restores earlier search queries with Back and Forward, even when the search field has focus, and limits how many Browse pages and spelling suggestions it keeps in memory.
- **Downloads:** keeps different release years separate when films or shows share a title.
- **Debrid:** no longer reuses the previous account's links or saved transfer IDs after you change its key. This also applies to Nyaa and torrent-based add-ons.
- **Import from another site:** reports an interrupted title lookup instead of showing an incomplete list as ready to import.
- **IMDb imports:** leave unrated list entries as Want to watch instead of marking them Watched.
- **List imports:** return an invalid-site message rather than a server error when the request body is null.
- **Roku:** rejects invalid episode numbers instead of opening a different episode, and problem reports correctly identify Roku rather than Fire TV.
- **Catasong:** keeps winning streaks through daylight-saving changes and no longer applies an in-flight guess to the wrong daily round at midnight Eastern.
- **Confirmation dialogs:** keep Tab and Shift+Tab inside the dialog and return focus to the control that opened it.
- **Desktop:** Copy image puts the picture on your clipboard so you can paste it into another app.

## 4.9.2 — 2026-11-29 — Smoother Fire TV

### New

- **TV:** profiles can connect to your own computer's Catalog with a code: Settings → Connect your computer. Only the profile you're on is connected.
- **TV:** title pages have Start over, to play a half-watched episode or film from its beginning.

### Improved

- **TV:** subtitles are timed to the video for every source, not only Showbox, with the computer doing the work.
- **TV:** "Timing subtitles to the video" shows for a few seconds at most.
- **TV:** caption menu is a narrow panel on the right, opens on the subtitles in use, and has one choice per line.
- **TV:** Back from the player goes back straight away.
- **Live TV:** on the TV: Replays' sports and esports games are one sliding line each, with their counts spaced apart.
- **Live TV:** tries a game's other channels by itself when one won't play, and checks a game's channels again when it starts.
- **Live TV:** replay cards are tidier: the line about where they play is gone.

### Fixed

- **TV:** Left goes to the side menu from the first item on any screen.
- **TV:** holding Down no longer loses the highlight or jumps back to the top.
- **TV:** sport picker fits on the screen, and Done can be picked without choosing a sport first.
- **Player:** a jump made while a video is still loading is kept, instead of going back to where it was left.
- **Player:** holding the arrows to skip a long way moves the bar with every press, then loads once where you stop, instead of loading at every step and getting stuck.

## 4.9.1 — 2026-11-29 — Twitch and faster whispers

### New

- **Twitch:** opens Twitch’s own site inside the desktop app and the updated Android TV app (Android 9+), with a separate sign-in for each Catalog profile. Choose the Catalog window or a separate desktop window, and open multiple streams in tabs. Detected display ads are hidden and labeled video ad breaks are covered and muted.
- **Twitch:** has a start page like YouTube's: a moving wall of live streams, Open Twitch, Open in its own window, and browser-style tabs with back, forward, reload and a right-click menu (duplicate, copy link, close others). The ad panel on Twitch's front page is hidden.
- **Rotten Mango:** plays in Catalog's own player like any TV show, from her official YouTube channel (263 episodes, season 4 episode 18 onward). Watch starts at the first episode that has a copy.
- **Right-click menus:** on replay and channel cards, saved games, episodes, cast, sources, downloads, messages and profiles, with the same actions as each item's buttons.

### Improved

- **Live TV:** shows every replay in one list per sport, newest first; keep scrolling for older full and condensed games. Over 123,000 full and condensed games, matches, races and event broadcasts from 112 official YouTube sports and esports channels (MLB, NBA, NFL, NHL, NASCAR, MotoGP, WWE, Premier League, Paralympics, BWF, ESL, BLAST and more). Older uploads show the year they went up. New categories split out Esports (by game: Counter-Strike, League of Legends, Valorant, Rainbow Six Siege, Rocket League, Dota 2, StarCraft, Smash, Hearthstone, Overwatch, Halo and more), Olympic sports, darts, pool, chess, poker, sailing, action sports, shooting, robot combat, pickleball, badminton, netball and bowling. Liverpool matches no longer show up under Pool. Games with missing or broken posters use sport artwork.
- **Browse:** keeps the random crate's color while it opens.
- **Navigation:** lets you right-click section shortcuts to move or hide them. Use Section options to bring them back.
- **Friends:** get whispers and Watch Together updates the moment they’re sent, instead of up to a minute later.
- **Desktop:** pauses background animations and controller polling when you switch windows. Media playback can keep running.
- **Live TV:** opens faster, and Replays, sport filters and loading more while scrolling are now almost instant.
- **Live TV:** Replays show only games and full event broadcasts: previews, talk shows, recaps, practice streams, highlight cuts and repeat uploads in other languages are gone.
- **TV:** playback uses less memory, so videos with big, detailed scenes play more smoothly on Fire TVs.
- **Anime:** copies whose subtitles come as separate tracks are no longer labeled as having subtitles in the picture, so subtitles turn on by themselves.

### Fixed

- **Settings:** shows each source’s color as soon as the page opens.
- **Player:** tries another copy or offers a retry when a Vidfast stream fails to start.
- **Vidfast:** plays again in the desktop app: films and episodes that loaded forever now start in about 10 seconds.
- **Fire TV app:** reopens where you were instead of closing when the TV runs short of memory.
- **Player:** keeps the video already on its way when the picture stalls with plenty loaded, instead of starting the download over.
- **Player:** no longer shows "Timing subtitles to the video" after every stop to load, or on a TV that can't time that copy.
- **Player:** subtitles carried over from the previous episode no longer turn on over subtitles already in the picture.
- **Live TV:** replay cards no longer show "LIVE" as the title, and show no emoji.

## 4.9.0 — 2026-11-28 — Subtitles that stay in time

### New

- Tubi as a source: free films and TV shows from Tubi appear alongside other copies (desktop app only)

**Settings**
- The first Settings page shows every site Catalog plays from, as cards in each site's own colors, with whether it's online right now

### Improved

**Player**
- AllAnime's Cloudflare check is solved automatically instead of needing a manual click (Settings → Playback to turn off)
- Sources are checked automatically when you open the source picker instead of needing a button press
- Source chips on title pages stay steady while checking instead of flickering between states
- The Watch and Download buttons stay put once a source is found

**Online**
- Edit profile can change or remove your profile picture

### Fixed

**Online**
- A new profile picture shows in the sidebar and top bar straight away

**Settings**
- Settings → Library opens even when the kept lookups in the library file are damaged
- Settings → Services says "More Febbox accounts" instead of just "More accounts"

**Player**
- Picking an episode that isn't out yet says when it airs instead of "No playable source listed"
- Subtitles that slowly drift out of time through an episode now stay in time all the way through
- Shouted lines written in capitals stay at the bottom with the other subtitles instead of jumping to the top
- KickAssAnime streams load more reliably when the player page format changes

## 4.8.1 — 2026-11-26 — Skipping fixed after the next episode, and friend codes on profiles

### New

**Online**
- Every friend's code is on their profile, with Copy, to send to someone who wants to add them; right-click a friend's card for Copy friend code

**Settings**
- Watch progress: right-click a film or show to remove all of its progress at once

### Improved

**Live TV**
- Replays → From sports channels only shows videos YouTube says are still up, with no "check and play" line on each card

**Online**
- Names on friend cards with a banner stand out from the picture, gradients included

**Settings**
- Clear all watch progress sits at the bottom and asks you to type DELETE first
- Sports replays in Watch progress are one row, not a list with "S0E0" in it

### Fixed

**Player**
- YouTube copies and channel replays show their full length on the bar at once, instead of growing a few seconds at a time
- A YouTube copy no longer counts as watched or moves to the next episode when it catches up with what's loaded so far
- After moving to the next episode, the bar could read "0:00", captions went away, every skip went back to the start and the place wasn't saved: fixed
- Skipping, fast-forward and rewind no longer send a video back to the start when the player lost track of its length
- A skip that ends up somewhere other than where it was aimed is sent as a problem report

**Live TV**
- A sports replay moved to the mini player is no longer saved a second time as a film

## 4.8.0 — 2026-11-26 — YouTube as a source, Pluto TV, online status and Xumo Play

### New

**Sources**
- YouTube is a source: about 700 films and 4,600 TV episodes uploaded in full by their own channels, matched to the exact film or episode
- YouTube copies show under Watch and in Files beside the others, and play in Catalog's own player on the computer; iPhone and iPad open the upload in YouTube
- YouTube's auto-generated captions can be picked in Subtitles and audio, timed in Catalog's own caption style
- Pluto TV is a source: its free films and shows play in Catalog's player, on TVs and phones too
- Plex's free films and shows are a source, with no account
- KickAssAnime is a new anime source, with Japanese audio and English dubs
- Xumo Play is a new source: its free films and TV shows play in Catalog's own player, with no adverts
- Xumo Play's own English captions come on by themselves when its copy plays
- AllAnime is back: Cloudflare's check opens inside Catalog, and anime episodes that only AllAnime has can play again

**Live TV**
- Free TV: over 450 Pluto TV channels by category, with what's on now, what's next and how far along it is
- Replays → From sports channels: full matches, races and events from sports channels' own uploads, with thumbnails

**Browse**
- Actors searches everyone on TMDB, not only people in your library, and marks the ones in it

**People**
- A person's page has their biography, age, birthplace and what they do, with Movies / TV / Acting / Crew filters and sorting
- Composers, directors and writers show the work they did, not only parts they played

**Titles**
- A big backdrop across the top of the page, and a Trailer button

**Online**
- A status on your My profile picture: Online, Away, Do not disturb or Invisible, picked from the dot in the top bar or the status button in the sidebar. Friends see a green, yellow, red or grey dot on your picture; Invisible shows you as offline and hides what you're watching, and Do not disturb stops message pop-ups
- Invite to watch together, the small button in a friend's card: it starts a room and whispers them its code, with a Join button on their side

**Player**
- Settings → Playback → Picture: draw video without the graphics card's overlay, for a picture that jumps or flickers on one computer

### Improved

**Browse**
- Results load by themselves as you scroll, with no Show more button (also on people's pages, friends' libraries and More like this)
- Search answers sooner, and offers a spelling fix when a misspelled name finds nothing; / jumps to the search box
- Genre and sort filters show every match, not only the last year's titles

**Home**
- Films and shows sit above the anime calendar

**Titles**
- Anime-only sources are left out on films and shows, and sources that don't have it fold under one button

**Live TV**
- Channels show what game is on with real pictures, and whether each channel is online
- Replays: more channel replays load by themselves as you scroll
- Replays: each channel replay says what it is (Counter-Strike 2, League of Legends, Rainbow Six Siege…), with the match, the event and the date

**Online**
- Friend cards show the friend's banner, are opened with a click anywhere on them, and only say what they're watching
- The Friends tab shows how many friends you have
- The status button under My profile is just the dot and its name

**Player**
- A copy missing a part, or one that fresh links can't get playing, now moves on through the episode's other copies instead of staying stuck
- On a TV, the player waits longer for each part of the video before asking again, so slow Wi-Fi can still start a video

**Look**
- Titles with no poster show their name on a dark card instead of a grey box
- Settings opens on cards for each part, and the library's folder can be copied

### Fixed

**Sources**
- Pluto TV films that wouldn't play now do
- AllAnime no longer opens while another anime source is playing
- Live TV's schedule showed no games when its site moved

**Player**
- A paused video is no longer reported as stuck loading
- The next episode starts with the subtitles made for its own copy, not ones like the last episode's that can be out of time
- Subtitles made for the copy playing are no longer swapped for another release's when auto-timing thinks they don't match
- Subtitles retime while paused and right after switching copies
- Captions that come on by themselves skip files typed all in capitals when a normal one is there
- Watch along jumps to where your friend is, even when your copy of the film goes by a slightly different name
- Streaming Catalog on Discord keeps its frame rate while the window is covered or the screen is locked

**Titles**
- A show's season count under its name matches its season buttons (a long show said 2 seasons while showing 18)

**Browse**
- Letters typed in the search box are no longer taken away when an earlier search comes back

**Messages**
- The quick-reply box no longer fills with old messages; they're under All messages
- Escape in the chat box closes the box instead of leaving full screen

**Phones**
- A phone that can't reach Catalog says what to check: Tailscale on the phone, and the computer awake with Catalog open
- Catalog on a phone can't get stuck pinched in, with pages wider than the screen

## 4.7.2 — 2026-11-23 — Showbox plays on Fire TVs again, and remembered profiles

### New

**TV**
- "Remember this profile on this TV" on Who's watching: that TV opens straight as you

### Improved

**TV**
- When the picture keeps failing, the player offers a lower quality instead of fetching new links and trying other sources

### Fixed

**TV**
- Showbox videos on the Fire TV showed one picture and then reloaded over and over since 4.2.1
- Shows like Bleach now switch to their full list of seasons within seconds on the TV, not on a later visit

## 4.7.1 — 2026-11-23 — Sources on every title, and TV fixes

### Improved

**Library**
- Home is at the top of the library menu, above All

**Titles**
- Every source's answer shows under Watch each time a title opens, and is looked up again live after an hour
- A source that wasn't asked because another already had it no longer shows as crossed out

**TV**
- The TV stops timing subtitles itself when it keeps stopping to load

### Fixed

**Sources**
- AllAnime is off for now: its episodes showed as ready to play, then loaded forever
- Shows like Bleach could stay on another site's seasons after Showbox was briefly busy

**TV**
- The "new Catalog TV app" notice is a whole screen with both ways to update: Update now, or Downloader's steps and code
- OK on its buttons works, Later and Back put it off for a day, and it says so when Update now didn't start

**Roku**
- A Roku with an older app says exactly where on the computer to install the new one

## 4.7.0 — 2026-11-23 — Old cartoons, Nyaa anime, and a Home page

### New

**Home**
- A Home page: the week's new films, shows and anime, and new episodes of your shows
- This week is now called Home
- Anime laid out by the day it aired, today marked
- Previous and next arrows on the featured releases
- New to stream shows a film's first digital or disc release, anywhere
- A dot marks a new week from Monday until you open it
- Opens first, unless you choose Library in Settings → Personalization → Open on
- Back from a title returns to Home, where you left it
- Home on TV, with featured releases and rows made for the remote
- Continue watching and new releases from your watch list, on Home
- Home replaces Continue Watching in the library menu
- Films already watched, played or added before this week stay out of new streaming releases
- Followed shows stay in New episodes and Coming up, without repeating in the watch list

**Sources**
- Nyaa: fan releases of anime, including old shows no site streams (Settings → Services, with a debrid service)
- Got through your debrid service, so your connection never joins a torrent
- One nobody has asked for yet says how far along it is
- Its subtitles come from inside the file
- Played when picked in Files, or when nothing else has the episode
- An episode nobody is sharing yet is kept waiting in Settings → Services, looked for every few hours, and got once someone shares it
- Old cartoon series from a few trusted video collections, played in the Catalog player (on TVs and phones too, with Catalog open on the computer)
- AllAnime (mkissa.to): another anime source, Japanese audio and English dubs, found by the desktop app

**Adding**
- Import everything you've watched from MyAnimeList, AniList or Kitsu by username, or from a Letterboxd or IMDb export
- Statuses, scores and how far you got come along, and a show's seasons come in as one title
- A new Add page: search with posters, and the other ways to add below it

**Look**
- Move and zoom the background picture, the app icon and your profile picture to fit
- Change the size and place of a logo picture
- After an update, a card you can close says what's new, once per version on each device

**Profiles**
- Name styles can glow and shimmer on top of a color or a gradient

**Watch lists**
- A watch list you've seen all of says Finished, on your lists and when adding one

**Player**
- Showbox episodes are downloaded ahead onto the computer too, while plenty of the day's Febbox allowance is left

### Improved

**TV**
- A TV app that can't update itself, or whose update didn't install, shows the Downloader steps to get the new one

**YouTube**
- The moving background appears sooner, with pictures kept between launches and refreshed without waiting

**Home**
- New films, shows of yours and your watch list's releases come in faster when Home first asks TMDB for them

**Player**
- Cast and Download are back on the player's top bar
- Removed Picture glitching and Add a video link from Files; previously marked glitchy copies are still skipped
- Files stays inside the window, including in the mini player
- Watch groups announce when someone joins or leaves; changing copies while paused stays paused

**Online**
- Profiles open at once after the first time, and My profile is ready before you click it

**Titles**
- A title's page opens at once the first time, with its saved details, and corrects itself if it was matched to the wrong film or show

**Subtitles**
- Subtitles asked for twice at once download only once, saving your OpenSubtitles allowance
- Old anime's fan subtitles from Kitsunekko, when there are no official ones
- Subtitles that come as pictures are read into text, styled like the rest
- DVD-style picture subtitles inside MKV files are read too, as the file arrives
- Signs and on-screen text in subtitles show at the top instead of piling onto what's being said
- Dub captions are found for more anime episodes

### Fixed

- An episode no longer stops partway when a source is slow to send the next piece: the player waits for it
- Subtitles no longer "don't match" after the next episode starts by itself
- A show no longer gets another show's subtitles because its name starts the same way
- Anime captions stay findable after AnimeTosho turns away too many lookups
- The MCU watch lists have The Fantastic Four: First Steps itself, not its premiere special
- The note at the top of the player no longer covers captions placed at the top
- Your profile picture shows in the top bar right after opening, not the grey stand-in
- The Music tab also shows on films and shows added by hand
- Downloads from sources other than Showbox no longer get refused for using up Febbox's daily allowance
- Resuming a download stops safely when its server sends the wrong part, instead of damaging the file
- Messages from someone you removed as a friend no longer count as unread forever
- Adding a friend by code takes away their waiting friend request, and yours to them
- A banner or profile picture changed twice in quick succession shows the newer one to friends
- A film series with no name no longer causes an error when Catalog starts

**Online**
- A title removed on another computer no longer removes one you typed in by hand with the same name and year
- Late watch-together updates no longer rejoin a room you left or change the room you just joined
- Switching between friends' shared files no longer shows the previous friend's library when it loads late
- Each conversation keeps its own unsent message, and a message you send stays in its own conversation

**Updates**
- A Mac update that runs out of disk space reports the error instead of closing Catalog; interrupted downloads close their temporary file

**Live**
- Leaving Live stops its empty-schedule retries, including when a reply is still arriving

**Player**
- A copy you pick in Files no longer switches to another copy because its audio language is unknown
- You can pick another copy in Files while a slow one is loading
- Anime copies in Files no longer appear and disappear when a source is slow
- Some copies and downloads that failed to start now start reliably
- Plain video files offer their audio tracks on the computer and follow the same language choice as streamed copies
- Starting something in Catalog's window pauses the mini player, instead of both playing at once
- A copy or episode still loading no longer replaces the one you just picked
- Automatic subtitle timing that arrives late no longer changes your captions after you switch subtitles, audio or episode
- Opening a show again no longer adds duplicate dubbed copies to Files
- Subtitles still loading when the next episode starts no longer appear over it, and your choice carries over in the same language
- Opening a particular episode no longer returns to a different episode kept in the mini player
- A failed cast lookup no longer leaves the previous episode's actors showing
- A video that finishes loading after you leave the player stays paused until you return

**Sources**
- Saving a download to your computer works when its name has non-English characters, such as Japanese
- After a download fails, the next one waits until the failed one has fully stopped
- Videos played through your computer keep loading ahead after a copy change
- Nyaa and AllDebrid pick the right episode from multi-episode copies
- More videos played through your computer on a phone or TV start and keep playing

**Library**
- Browse's Show more keeps keyboard focus while more titles load
- Browse's search and year fields follow Back and Forward
- Browse keeps Show more pages and your scroll position when you go Back from a title
- A Remove from library that fails leaves the title as it was, in Browse and on your other computers
- Browse no longer adds results from an old filter after you press Show more and change the filter
- Title, Add page and franchise searches no longer show late results for text you've changed or cleared
- Closing and reopening Random no longer lets a previous roll replace the new pick
- Library search finds % and _ exactly as you typed them
- Library backups include your latest changes even while Catalog is open
- JSON backups keep note history and saved franchise watch lists
- Restoring takes a backup downloaded from Settings, and a failed restore leaves your current library in place

**Phones**
- On a phone, Browse's Filter panel no longer runs off the left of the screen, cutting off Genre and the years
- Videos kept on your phone reopen where you left them, even at the very start or after rewinding offline
- Browse filters and the library sort menu stay on the screen
- Printable export tables scroll sideways on narrow screens without changing the printed page
- The iPhone app has a Connect to another computer button in Settings → TV and phones, and its setup steps point there

**Roku**
- Picking an unavailable episode no longer starts a different one, and From the start ignores the saved place
- Direct video files and Showbox playlists are sent to the right player
- Searches, filters and captions on Roku no longer jump back to older results
- Roku keeps your Catalog sign-in on your computer, never sent to video sites

**TV layout**
- Empty screens keep the remote's menu reachable, and Back from YouTube works like the other menu screens
- Samsung's Back key opens the menu or returns to the previous screen

## 4.6.0 — 2026-11-18 — Quicker messages and dates that fill themselves

### New

**Messages**
- The message box shows who to talk to at the top, unread first, with an All messages link
- Opening the box goes straight to whoever sent the newest unread message, with your earlier messages
- A message that comes while another window is in front also shows as a Windows notification
- Settings → Online can hide the chat button

**Library**
- Starting something sets its Started date, and Want to watch becomes Watching

**Friends**
- A title's page says which friends are watching it now, not only who watched it

### Improved

**Online**
- Messages, profiles and syncing reach the server much faster on lines where looking up its address was slow
- Messages are checked every minute while a video plays, even with another window in front
- Progress goes to your other computers a few seconds after you pause or stop, and a show picks up from your other computer's newest episode
- Friends' profile pictures and banners open at once the second time

**Settings**
- Problem reports say when they were last looked at

**Player**
- A picture that stalls with plenty loaded ahead goes on after about a second and a half, not six

**Subtitles**
- Translator thanks, "Subtitle translation by" lines and subtitles with a web address in them are left out

### Fixed

- No chat button when you have no friends yet
- The Friends page no longer shows someone watching something from hours ago for a moment
- Settings check boxes only change when you click the box or its words, not anywhere on the row
- Undo in Notes takes back a paste in one step

## 4.5.1 — 2026-11-17 — Your own logo and app icon

### New

**Settings**
- Personalization can change the logo: Catalog's own with a dot in any color, your own words, or a picture
- Personalization can change Catalog's icon on the desktop, the Start menu, the taskbar and its windows: the pink circle, a circle in another color, or a picture
- With a code on, holding Ctrl shows the usual words until you let go

**Friends**
- A friend's library has an Anime tab, and can show their Want to watch, Watching, On hold and Dropped

**Titles**
- A film's page shows the day it came out

### Improved

**Player**
- Skip Intro and Skip Recap fade away after a few seconds with nothing on screen, and come back when the mouse moves
- Next Episode waits for the closing credits; with none known, it shows only in the last 40 seconds

**Browse**
- Random never gives the same title again soon, picks from far more than the most popular few, and the box is a new color every roll

**Settings**
- The code's wording covers many more lines: profiles, friends, messages, Settings and the player's buttons

### Fixed

**Friends**
- Profiles open again late in the day, after the online server has had a busy day
- A friend's library file no longer shows them twice under two names in "watched this"
- A name in the banner's own color is no longer drawn over the banner
- Your picture in the top bar comes back by itself after the server didn't answer once

**Player**
- Skip Intro uses the time most people agree on (Dungeon Meshi's lasted ten seconds too long)
- A problem inside the player no longer stops every button in Catalog; it offers to reload the player

**Library**
- A show you're caught up on no longer says "1 episode waiting" for an episode that's only announced, and it counts as just finished
- A status picked in the library no longer stays on for good, hiding titles added since; it lasts until Catalog closes, says "Showing only …" with Show everything, and the sort is still remembered
- Titles past the first 1,000 in a big library show up

**Titles**
- Shows that TMDB keeps as one long season (The Apothecary Diaries) have their episode pictures, and their seasons show without first listing every episode in one row

## 4.5.0 — 2026-11-16 — Friends on the TV and a steadier title page

### New

**TV**
- Friends on the TV: see who's watching what and watch along, accept friends, add a friend by their code, and see your own code
- When someone in your watch-together room starts something, the TV asks whether to join

**Friends**
- Highest rated on a profile can show just films, shows or anime

**Browse**
- Random can pick from more than one kind at once, like TV shows and anime together

**Settings**
- Turning a code on or off in Personalization plays a short animation instead of reloading the page
- Online shows the owner how much the online server is used each day, against its free daily limits

### Improved

**Friends**
- On your own profile, a title opens its page in your library, where you can change its rating
- A new rating shows on your profile straight away, and friends see it within half a minute
- Friends only see what you're watching while it plays, not while it's paused or set aside

**Player**
- A copy with no sound in the film's own language (or English) is passed over for another copy, so a dubbed cinema recording isn't what plays
- Subtitle timing you change yourself stays where you put it, even after reopening; Reset hands it back to auto-timing
- Subtitles made for the very copy playing are picked first
- Subtitles made of several parts are timed part by part, so a long film's second half lines up too

**Browse**
- Roll again has the same dice and glow as the Random button

**Library**
- A title's page no longer jumps around while it loads, so its rating can be changed straight away
- Watch and Download sit side by side
- The Watch elsewhere button is gone

**Security**
- Catalog only answers to this computer's own addresses, so a website can't reach it by pretending to be it
- Febbox sign-ins are only taken from this computer
- Only web and email links open outside Catalog
- Live TV captions are cleaned like every other subtitle

**Settings**
- Playback's stop log shows the newest five, one line each; press one for its details, or Show all

### Fixed

**Friends**
- Back from a title opened on a profile, or from the friends feed, returns there instead of to the library
- Changing a rating no longer puts a title under Watched lately for friends

**Messages**
- The chat button and Whisper work after going online, without restarting Catalog

**Browse**
- Trending now with a sort like Most popular shows what's on now, not shows from decades ago

**Player**
- Subtitles split into many parts no longer go first, as their parts can be in the wrong order
- Anime that HiAnime has only part of no longer lists HiAnime for the episodes it doesn't have
- An episode no source answers for says so after a minute and a bit, instead of loading forever

## 4.4.1 — 2026-11-16 — Debrid, Stremio addons, a new Random, and profile banners

### New

**Friends**
- My profile button with your picture beside Settings in the library, in the sidebar, and in Settings → Online
- Profile banners: any picture (a GIF can move) or a solid color across the top of your profile
- Name styles: twelve fonts, and one color, a gradient or a glow; friends see it on your profile and your card
- Nicknames for friends, seen only by you
- Remove friend on a friend's profile
- Keep your profile or your friends list private (Settings → Online)
- With no color picked, a profile's top takes its color from the profile picture (or the letter's color, with no picture)

**Browse**
- Random opens a box in the middle of the screen: click it and a pick bursts out, glowing gold, purple, blue or silver by its rating
- Watch now, Want to watch or Completed straight from the pick, and Roll again without the window closing
- Really random (off unless turned on) picks from everything on TMDB, not only popular titles, for films, shows and anime
- Skip the box: the pick comes straight out
- Leave out what's in your library, or let it come up too; your choices are remembered
- An addon's lists (popular, top rated, a Trakt list...) show as rows at the bottom of Browse, with Show more

**Library**
- The stat tiles show your last three watched posters fanned out, tinted by them, with a progress bar along the bottom

**Sources**
- Debrid: with a Real-Debrid, TorBox, AllDebrid or Premiumize key (Settings → Services), every film and episode gets a 1080p and a 4K copy from it
- Only releases with sound Catalog can play are used, English ones first
- Stremio addons: paste an addon's install link in Settings → Services and every film and episode gets a 1080p and a 4K copy from it
- Addons that only give torrents play through your debrid service

**Live TV**
- Check which are on, in Channels: each channel says On or Off
- With nothing on the schedule, Live TV opens on Replays

### Improved

**Messages**
- The box for typing a message is solid instead of see-through; messages that pop up while watching stay see-through
- A click anywhere else closes the message box (what you typed is kept)

**Online**
- Asks the online server far less often when nobody is using Catalog or chatting; messages still arrive within 15 seconds during a conversation
- Only real problems are reported: stops of 4 seconds or more and frozen pictures, not short pauses or small jumps back

**Settings**
- Key boxes in Settings → Services look like every other box
- Shorter, plainer wording across Settings
- Updates: only the newest version is opened out; the rest open with a click

**Phones**
- Three titles across in the library and Browse
- Menus (the ⋯ on a title) stay on the screen instead of running off its edge

**Friends**
- Watched lately shows the date for anything older than yesterday

**Browse**
- The Random button stands out

### Fixed

**Friends**
- A friend's profile showed 0 films and 0 shows, and no posters in Highest rated, once they had watched more than 16 things
- A friend on an older Catalog showed "Nothing to show yet": what they watched shows now
- Catalog offered you something you had started yourself, from an old watch-together room
- Rooms that started by themselves while you watched now end when you stop, so you're not left in a room alone

**Browse**
- Genre filters for TV and anime: Sci-Fi no longer shows Game of Thrones, Lucifer or The Walking Dead; Fantasy, War, Horror and Romance are tighter too

## 4.4.0 — 2026-11-15 — Profiles, messages and watching along together

### New

**Friends**
- Profiles: when someone joined, their favorites, highest rated, what they watched lately and their friends
- Edit your own profile: a line about you, up to eight favorites and a color
- A friend's whole library, with films or shows, sorting and search
- Messages: whisper to a friend; it shows in the corner of their screen for a few seconds, even while they watch
- A Messages page with every conversation and what's unread
- Group chat in a watch-together room
- Press Enter anywhere (even in the player) to send a message; Tab picks who it goes to
- Right-click a friend for their profile, library, a whisper, or ways to watch what they're watching
- Your friend code stays the same for good (New code if you want a different one)

**Watch together**
- When someone in the room starts something, everyone else is asked to join; or join by itself every time

**Title pages**
- A Music tab beside Cast: who did the music, the soundtrack's songs, and an anime's openings and endings

**Fire TV**
- Install or update the TV app from the computer (Settings → TV and phones), like the Roku: after ADB debugging is turned on once, nothing to press on the TV

**Linux**
- Catalog for Linux, as an AppImage that updates itself

### Improved

**Friends**
- Friends are big cards at the top of the page; starting a room is below them
- Watch along starts at the friend's place and follows them; Start it myself and Want to watch are there too
- Friends' watched lately shows the episode for shows and anime
- Watch along is on unless you turn it off

**Watch together**
- When a player pauses by itself to change to a sharper copy, the others see why instead of "paused"

### Fixed

**Friends**
- The add-a-friend button said "alt:Add"
- Adding a friend closed your code and gave you a new one

## 4.3.0 — 2026-11-15 — What friends watched, Continue Watching on every computer, and Random

### New

**Friends**
- What friends watched lately, with their ratings (a few from each, so one person adding a pile at once doesn't fill it)
- People your friends know, to ask to be friends; and a friend's own friends, from their name
- Watch along follows a friend's player without controlling it; a room is still for everyone controlling it together

**Browse**
- Random: a well-known film, show or anime you don't have yet, with Another one (it starts on the kind you're browsing)

**People**
- Video games someone voiced, and who they voiced in them, on their page (from Wikidata)

**Catalog online**
- A name of your own when going online, instead of the computer's name

### Improved

**Catalog online**
- Keeping your library and Continue Watching in step between your computers is on from the start
- Titles you remove on one computer are removed on your others too (can be turned off); a copy of the library is saved first each day
- Continue Watching comes across too: an episode watched partly on each computer ends at the farther place on both

**Friends**
- The Friends page shows at once, and opening a friend's file takes one small line

**Browse**
- The anime lists go on about twice as long, and the best-known all-time titles are no longer skipped

**Player**
- A slimmer bar at the top that fades into the picture: Autoplay, Auto-skip, Autosync, Cast and Download are in the settings menu now
- Subtitles, their timing and the audio track are one button and one menu
- The picture fits the screen unless you pick Fill
- The subtitles picked for a show are remembered for its next episodes on every screen, so a file timed for another release doesn't come back
- A copy with subtitles in the picture comes after a clean one in the same language
- Speed is one row of buttons in the settings menu
- The Sharpest tag stays on one copy instead of swapping back and forth
- While another source has the title already, a source that's still looking goes quiet

**Episodes**
- Episodes with no picture of their own show one of the show's pictures instead of a grey box
- Specials (OVAs, films, extras) are listed on a show's page after its last season
- A show's cast is on its page even when its own site has none, without opening an episode

**Sources**
- A source that said it hasn't got a title isn't listed for it (they failed straight away when picked); Vidfast is asked too now

**Friends**
- Friends' "Watching now" goes as soon as they stop, the page asks again every 15 s and when you come back to it, and there's a Refresh button

**Live TV**
- Channels say whether they played or didn't when last tried, and the ones that didn't go last
- A channel that isn't on says so within a minute or so instead of loading forever

### Fixed

**Player**
- Without a Showbox sign-in, "Only Showbox has this" came up though other sources had the film or episode
- The Watch check left out HiAnime, so anime only it had seemed to be Showbox's alone

**Browse**
- TV shows by genre found nothing for Sci-Fi, Thriller, Action, Fantasy, History, Horror, Romance and War
- A slow answer from TMDB could leave Browse loading for minutes, the bar at the top stuck

**Friends**
- Whoever started a room didn't see who joined it

**Catalog**
- Without a TMDB key, pages stayed empty or kept loading and nothing said why: now a note at the top says so
- The old maroon color stayed after updating from before 4.0: it's the pink now

## 4.2.1 — 2026-11-15 — Quicker starts and jumps, and a tidier Settings

### Improved

**Player**
- Episodes start, and jumps land, much sooner when the video's server is slow: the piece needed now comes in parts, several at once
- Going back a few seconds no longer waits on pieces fetched for the spot you left
- Autoplay into the next episode starts almost at once (its first moments are fetched before this one ends)

**Settings**
- Seven pages instead of twelve: Storage is in Library, Watch Progress in Playback, your name and picture in Online, and Watch on TV, Phones and the PIN lock together in TV and phones

### Fixed

**Player**
- A sound piece that the server was slow to answer was asked for again every 5 s and never came, holding a jump back for 10 s or more

**Subtitles**
- "Please rate this subtitle at %url% / Help other users to choose the best subtitles" is taken out

**Settings**
- Picking another page from Settings' list keeps you where you'd scrolled to, instead of jumping back to the top
- Problem reports only show on the computer that reads them

**Watch list**
- The Fantastic 4: First Steps was the World Premiere special in the Marvel lists, so the film you watched didn't count

## 4.2.0 — 2026-11-14 — Catalog online: friends, watching together, and your library on every computer

### New

**Roku**
- Add profile on Who's watching
- Who's watching every time the Roku app opens, as on the Fire TV

**Online** (Settings → Online, with the join code)
- Friends: add one with a code, and see what each is watching now (the library's Friends)
- Watch along: turn on "Let friends watch along with me" and friends get a button that puts them in step with what you're watching
- A title's page says which friends have watched it (on TVs too); click it for everyone and what they rated it
- That works for friends who shared their library as a file too, with nothing online needed
- Settings → Profile: your name and picture online, one for each profile
- Watch together: start a room, give out its code, and play, pause and skips happen in every house
- Watch together: when whoever started the room goes to another episode, everyone goes with them
- Your watch progress in step between your computers (join them with a code)
- Your library in step between your computers too (statuses, ratings, reviews); it shows what will change first, and never removes a title
- Problems send themselves: a video that stopped to load, subtitles that wouldn't match
- Intro and credit times one Catalog works out are used by the others
- A TV can be connected with a six-digit code instead of the computer's address (TV app 1.10)

**Downloads**
- Showbox's copies can be downloaded while enough of the day's Febbox allowance is left (some is always kept for watching)
- Episodes fetched ahead to stop buffering are listed under "On this computer for now", with Play, Keep and Remove

**Phones**
- A download kept on the phone plays in Catalog's own player

### Fixed

**Roku**
- Each profile sees their own library and Continue Watching
- Replays that wouldn't play on some Rokus play again, in the best quality that Roku can show
- A video that won't start in its best quality starts one quality lower, not the blurriest
- Captions keep trying the next subtitles until one matches the video (they stopped after the first check)
- The next episode starts with its own best captions, not the ones picked for the one before
- Skip recap shows when a recap comes straight after the intro (it said Skip intro)
- Switching seasons quickly no longer shows the episodes of the season picked before
- Back on Who's watching when the app opens leaves the app
- Home says "Nothing here yet" for a new profile instead of staying blank
- A failed search says so instead of "Searching…" forever

**Player**
- A film whose Showbox copy is blurry starts on a clearly sharper copy from another source, from the start or where it was left
- Looking for a sharper copy no longer slows the film playing (it buffered for about 20 s)
- Captions re-time themselves after switching to another source's copy
- Resuming on another copy starts a few seconds before where it was left, with captions timed to that copy
- A musical's captions are no longer called "don't match" (Hamilton: nearly every line is sung)
- A show's newest episode is fetched onto the computer as soon as it's out and plays from there (7Movies and Movy: it was the episode that buffered, on TVs most of all)
- Opening a show's page, or resting on it on a TV, fetches its first minutes ahead (7Movies)

**Search**
- Searching "Fantastic Four" shows "The Fantastic 4: First Steps" near the top (numbers count written either way, in Browse and the library)
- A well-known new film or show comes before older, little-known ones with the same name

**Fire TV**
- A TV that couldn't reach the computer keeps trying by itself, and finds it again when the router gave it a new address
- Updating the TV app shows the steps for Fire TV's "Install unknown apps" switch, and carries on by itself once it's on
- Later puts the TV app update off for a day
- A TV on the computer's layout offers the TV layout back on the library
- Picking a profile works on a TV that's on the computer's layout (it always stayed on the owner's)
- Use the normal layout in the TV's Settings asks twice

**Phones**
- YouTube on an iPhone says it isn't available there yet (videos stopped after a minute)
- YouTube opens straight away
- Add account and other Google sign-in pages in phone YouTube say to sign in on the computer, with a button that opens the sign-in there (they were a black screen)
- A title's page shows that profile's own list, and adds to it
- Browse no longer marks the owner's titles as in another profile's library

**Updates**
- A check GitHub fails is tried again by itself before saying it couldn't check

## 4.1.4 — 2026-11-09 — The Roku player's menu, captions in Catalog's style, and everyone's own library on phones

### New

**Roku**
- Down (or *) while watching opens the player's menu: captions, auto-timing, caption delay, size, source, sound, next episode
- Captions drawn in Catalog's own style, timed by the computer like on the Fire TV
- Settings: caption size, caption look, auto-timing
- The Roku says when the computer has a newer version of its app

### Improved

**Roku**
- Episodes show straight away on a show's page
- Live TV comes back to the game you were on
- Replays stay in their top quality

**Live TV**
- The next pieces of a game are fetched ahead, so there's less buffering

**Fire TV**
- Live TV comes back to the game you were on

**Browse**
- A slow shelf no longer holds up the whole page

### Fixed

**Roku**
- Live TV's buttons can be read
- Highlights in the Library, Search and Live TV are no longer cut off
- Only one loading circle
- An episode copy that's really another video is turned down

**Subtitles**
- Films that share a name with an anime no longer get that anime's subtitles

**Phones**
- Each person's phone shows their own list, not the whole household's library

**Settings**
- Install on Roku finds the Roku on computers with Tailscale
- Updates says why it couldn't check

## 4.1.3 — 2026-11-09 — Roku films and shows play, and Live TV search on the Roku

### Fixed

**Roku**
- Films and episodes play instead of backing out or skipping to the next episode
- A video the Roku can't play says so instead of moving on
- One loading circle instead of two

### New

**Roku**
- Search in Live TV: teams, leagues and channels

## 4.1.2 — 2026-11-09 — Roku plays again, a tidier Roku menu, and Extended Edition subtitles

### Fixed

**Roku**
- Films and shows play instead of saying "Couldn't find that to play"
- The menu's names hide when you leave the menu
- No dark strip at the edge of the open menu
- Down from Live TV's sports reaches the games
- Profile highlight no longer cut off at the top
- Loading text sits in the middle of the screen
- YouTube results no longer overlap their text

**Subtitles**
- Subtitles made in parts (old CD and DVD rips) are offered joined as one
- Subtitles made for the cut that's playing come first, even with long end credits

### New

**Roku**
- YouTube opens on a Home of videos from each of its places

## 4.1.1 — 2026-11-09 — Roku installs fixed, and Live TV picks the game's own channel

### Fixed

**Live TV**
- Games open on the league's own channel, like NFL Sunday Ticket, not a city's station showing other programs

**Roku**
- Install on Roku no longer stops with "ECONNRESET" every time
- A wrong Roku developer password now says so

## 4.1.0 — 2026-11-08 — YouTube tabs, the player kept loaded, sharper copies, and Live TV working again

### New
- **YouTube**: tabs, as in Chrome: + or Ctrl+T opens one, Ctrl+W closes it, Ctrl+Tab moves between them
- **YouTube**: Ctrl+click or middle-click a video to open it in a new tab; right-click a link for Open link in new tab
- **Player**: leaving the player keeps the video loaded, paused, for 30 minutes; coming back carries on at once, with no reloading or re-timing
- **Player**: Now playing at the top of the sidebar (bottom left on phones) goes back to the video; its x closes it
- **Notes**: Ctrl+F (or the magnifier in the toolbar) finds text in a note, with every match highlighted and Enter for the next
- **Player**: the Files menu shows each copy's real sharpness in Mbps and marks the sharpest
- **Player**: a film whose Showbox copy is weak plays a clearly sharper copy from another source, with the same sound
- **Phones**: YouTube button on the library page

### Improved
- **Phones**: Turn on the phone address answers in about a second (it took 20)
- **Sidebar**: no stray dot between the library and Browse
- **Notes**: the picture button is an icon

### Fixed
- **Febbox**: Add another account signed the new account in over the main one; it now gets its own window and is added
- **Febbox**: signing in with Google no longer says the window closed while it is still open
- **Live TV**: games loaded forever after the site changed how it sends its streams
- **Roku**: installing from Settings → TV said it couldn't reach the Roku; it now installs, or says what went wrong
- **Fire TV**: YouTube's thumbnails are sharp and it's no longer zoomed in (TV app 1.8)
- **Phones**: Downloads, Live TV and YouTube have a way back to the library, and back links are easier to tap
- **Phones**: a video held upright shows the whole picture instead of a cropped middle
- **Phones**: Live TV's tabs and the Febbox buttons in Settings → Services fit the screen; YouTube's note wraps

## 4.0.0 — 2026-11-08 — YouTube with no ads on every screen, a new look, and styled anime subtitles

### New
- **Fire TV**: YouTube in the menu, with all of YouTube's own screens and sign-in, and no ads (needs the TV app update below)
- **Fire TV**: the TV app updates itself from the computer from now on (this one update still goes through Downloader, and keeps everything)
- **YouTube**: on the computer from the sidebar, in its own window: YouTube's normal website, with no ads before videos and ad tiles hidden
- **YouTube**: the window opens at once after the first time, and Catalog's YouTube page shows when it's closed, with Open YouTube
- **YouTube**: a switch on the YouTube page opens it inside Catalog instead, filling the whole window; the pink circle beside YouTube's logo comes back
- **YouTube**: a big Open YouTube button over a moving wall of what's on YouTube; the page no longer opens YouTube by itself
- **Downloads**: download from a title's page without opening the player: a film, any of a show's seasons, or the whole show at once, with English captions
- **YouTube**: Sign in on the computer shows Google's sign-in over the YouTube window (through Microsoft Edge or Chrome) and closes it by itself when done
- **Roku**: YouTube in the menu: search and play without ads, through Catalog on the computer
- **Controller**: an Xbox or PlayStation controller works on the computer: the D-pad moves, A picks, B goes back, X opens a title's options
- **Controller**: in the player, A or Start plays and pauses, the shoulder buttons skip 10 s (triggers 30 s), Y goes full screen
- **Player**: the Files menu says when a copy has more than one language, like "Japanese + English"
- **Sources**: HiAnime for anime, in Japanese with English captions and the English dub, up to 1080p
- **Sources**: Vidfast for films and TV, up to 4K, on the computer and TVs (needs Catalog open on the computer, like Movy)
- **Library**: shows you're caught up on count down to their next episode ("New ep in 3 days"), on the computer and TVs
- **Audio language**: each profile can pick Spanish, French, German or Hindi, and films and shows play dubbed in it where Movy has a copy (Settings → Playback, and the TV's Settings)
- **Ratings**: rate with 10 stars instead of 5, for halves like 8.5 (Settings → Personalization → Ratings)
- **Subtitles**: on the computer, Whisper also checks the timing by matching the words said to the subtitles (English talking), and its answer wins
- **Theme**: a Custom theme: pick every color yourself (background, cards, text, lines and more), each with its exact hex code, and copy the codes to share (Settings → Personalization)
- **Episodes**: a show's page on the computer lists its episodes by season, like the TV: click one to play it, with Up next marked
- **Logo**: Catalog has a logo: "catalog" with a pink circle for the o, at the top of the sidebar, the library, the sign-in screen and exports
- **YouTube**: on phones, all of YouTube (home, subscriptions, comments, Shorts, your library) on YouTube's own mobile site, with no ads, through Catalog on the computer
- **YouTube**: everyone's phone has their own YouTube account: sign each person in on the computer's YouTube page, under Phones
- **Roku**: YouTube's own Music, Gaming, News, Sports, Live, Movies and Podcasts, in rows like YouTube's TV app; channels and playlists open their own rows
- **TV**: the logo at the top of the TV menu, on the Fire TV and Roku: the pink dot, and the whole name when the menu opens
- **Fire TV**: the TV switches to each video's own frame rate (24 for films), so slow pans don't judder; turn it off in the TV's Settings (needs the TV app update)
- **Subtitles**: anime subtitles' signs and songs show as their makers styled them, placed on the sign, with karaoke and the file's fonts; the talking stays in Catalog's own style (on the computer and phones; Signs and songs in the subtitle menu switches it)
- **Episodes**: a show's page has Episode ratings: every episode's IMDb rating in a chart by season, colored from great to bad, with each season's average

### Improved
- **Player**: volume goes up to 400%, with nothing holding loud parts back
- **Player**: the next episode's link is fetched before the credits start, so Next Episode during long credits starts sooner
- **Mini player**: opens and goes back without reloading in front of you; it takes over at the exact spot
- **Subtitles**: signs-only tracks say they're written text only, show how few lines they have, and aren't auto-timed
- **Subtitles**: auto-timing works about twice as fast
- **Subtitles**: reopening an episode keeps its timing instead of working it out again, on every source
- **Subtitles**: with captions on, the next episode's timing is worked out on the computer before it starts (Showbox)
- **Skips**: a recap straight after the intro can be skipped right away, with no gap between the two
- **Episodes**: episodes not out yet say how long until they air ("Airs Sat, Nov 7 · in 3 days")
- **Sources**: Showbox is optional: without a Febbox login, the other sources just play, and Settings → Services offers it
- **Settings**: with the wide layout, Settings uses the whole window, in two columns on a big screen
- **YouTube**: the YouTube page says No ads in bold
- **Player**: films with a 4K copy on Showbox play its 1080p, made from the sharper source (IMAX copies show the taller picture); a 4K copy with no 1080p falls back to the 1080p file
- **Theme**: Catalog's own pink, the icon's color, is the color everything starts with (Settings → Personalization → Color still changes it)
- **Buttons**: text on light accent colors like Catalog's pink is dark, so it's easy to read
- **Title pages**: tidier: your rating, status and progress sit beside the poster (status is one menu), and where to watch, awards and tags fold into More about it
- **Roku**: Catalog's pink everywhere the old maroon was, with dark text on pink, as on the Fire TV
- **TV**: a show the player numbers its own way (like Re:Zero's 4 seasons) shows each episode's picture, length and summary on its title page

### Fixed
- **Player**: video no longer turns choppy on another monitor while a demanding game runs (Destiny 2)
- **Settings**: with the wide layout, Updates and Playback no longer leave half the page empty: What's new and the stop log run across the page
- **Subtitles**: auto-timing no longer calls loosely timed subtitles wrong too early (Ice Age 3's R5 ones fit after 17 minutes of sound, and it gave up at 13); films with a long quiet opening fit sooner
- **Subtitles**: R5 subtitles (made from early pre-release copies) are listed after proper ones
- **Subtitles**: auto-timing is on again for everyone; turning it off is remembered
- **Phone app**: the Home Screen icon is a pink square, not a pink circle on black
- **Subtitles**: auto-timing no longer puts some films' subtitles a couple of seconds early (their sound was read slightly short)
- **Player**: a source the internet provider blocks is reached anyway where it can be, and otherwise says it may be blocked
- **Showbox**: no "only anime will play" banner without a Febbox login, now that the other sources play everything
- **Desktop app**: on a computer whose graphics Catalog can't use, it restarts without graphics acceleration instead of staying blank
- **Library**: a title marked completed from Continue Watching gets its ratings, synopsis and cast (it was added with only its name); ones added that way before are fixed when opened
- **Library**: a title with no ratings says why
- **Library**: watching a film you'd already seen to the end counts as another watch
- **Subtitles**: more subtitle-team credits are left out ("Edited by …"), on the Roku too
- **Player**: switching the sound to a TV or headphones mid-video no longer freezes the picture when the volume is past 100% or captions are timing themselves
- **Library**: the window title goes back to Catalog after leaving a title
- **Subtitles**: accented letters in older subtitle files show properly instead of question marks
- **Player**: when the video reloads by itself (often after a long pause), it says so and stays where it was
- **Desktop app**: closing Catalog no longer shows a JavaScript error
- **Library**: titles added with only a name get their year and details shortly after Catalog starts, without opening each one
- **Downloads**: on a phone's plain address, the Downloads page says how to keep downloads on the phone to watch with no connection
- **Fire TV**: Back in YouTube goes back a step, as in the YouTube app, instead of sometimes leaving YouTube; holding Back leaves
- **YouTube**: the moving wall of thumbnails no longer jumps back every minute or so
- **Showbox**: a film never starts on a recording made in a cinema (TELESYNC, CAM…) when a proper copy is listed
- **Personalization**: background pictures over half a megabyte can be used again (they said "larger than 20 MB"); the same for pictures in Notes

## 3.9.0 — 2026-10-31 — TV subtitles timed again, Roku installs from Catalog, and skip fixes

### New
- **Roku**: Settings → Watch on TV finds the Rokus on the Wi-Fi and installs Catalog on one, no web browser needed
- **Player**: double-click the volume slider to go back to 100%, and the percentage shows over it while dragging
- **Settings**: each Febbox account shows its name or email
- **Live TV**: take a channel or replay off Recently watched, or clear it all (the x on the computer, the menu button on the Fire TV, * on the Roku)

### Improved
- **Fire TV**: new TVs install Catalog by typing one code in Downloader (5785169)
- **TV**: the "TVs can't connect" notice only shows in Settings → TV, not on every page
- **Skips**: intro and credits times from the skip sites are used first; Catalog finds its own only where they have none
- **Skips**: intros that start after a long opening scene (up to 12 minutes in) are found
- **Skips**: a recap and an intro back to back are two skips again, so the intro can be watched
- **Skips**: Skip Intro and Skip Recap leave the last second, so the story's first words aren't cut off
- **Anime**: each show's Japanese or dub choice is kept with your profile, so TVs and phones start the same way

### Fixed
- **TV**: subtitles get timed to the video even while the computer is busy with other TVs (they could stay out of time for good)
- **Subtitles**: picking up where you left off brings back the subtitles' speed along with their delay (some were far out until re-timed)
- **Settings**: adding another Febbox account no longer fails with "No account was added" when it logged in fine
- **Computer**: things Catalog remembers on this computer (each show's audio and subtitles, volume) are kept after closing it; an update could put an anime back on the dub
- **Player**: a slow part no longer counts as "missing on its server" (it switched copies after pausing); it gets a fresh link instead
- **Subtitles**: opening an anime's last episode of a season no longer searches for episodes after it, so its subtitles come sooner
- **Skips**: credits no longer start early when an episode ends on a dark scene
- **Skips**: a show's real intro is no longer lost when a studio logo plays at the start of each episode

## 3.8.0 — 2026-10-31 — Catalog as a phone app, live captions timed by themselves, and mini player fixes

### New
- **Phones**: Catalog as an app on a phone's Home Screen (Settings → Phones gives the address and a code to scan)
- **Phones**: downloads can be kept on the phone and played with no connection, with captions
- **Phones**: each phone asks who's watching the first time, and keeps that person's Continue Watching and places
- **Mini player**: a fullscreen button, to fill one screen with it while using Catalog on another
- **Player**: a Hide button at the top of the episode list
- **Roku**: preview pictures while fast-forwarding and rewinding
- **Subtitles**: "Timing subtitles to the video…" shows while auto-timing works on them
- **Subtitles**: right-click a caption to copy it
- **Subtitles**: a Retime button in the captions menu works out the timing again
- **Player**: volume goes up to 300% for quiet videos, with loud parts kept from crackling
- **Live TV**: captions time themselves to the commentary, within seconds of a channel opening and more exactly as you watch
- **TV**: the computer says when Windows has set its network to Public (TVs can't connect then), with a button to set it back to Private

### Improved
- **Mini player**: opens on the picture and time it left off at instead of a black loading screen
- **Mini player**: resizes freely from any edge (it no longer grows diagonally when one side is dragged)
- **Mini player**: dragged by its title; the edges are left free for resizing
- **Subtitles**: the kind picked for a show goes on for each of its episodes, however the episode is opened
- **Subtitles**: the next episode's are picked from the same release when its file names differ, and timed on their own
- **Skips**: a recap and an intro back to back are one skip
- **Skips**: times also come from TheIntroDB, and from whichever site more people agree on
- **Skips**: black end credits are found from the progress bar's preview pictures, for any show or film
- **Skips**: end credits are looked for in more episodes when the next one's ending song is different
- **Player**: Japanese or the dub is remembered for each anime, not one choice for all of them
- **Subtitles**: captions appear right on time instead of up to a quarter second late
- **Library**: marking a show or film completed takes it out of Continue Watching
- **Player**: the volume set for a film or show is remembered on that device, and carries on to the next episode
- **Live TV**: several TVs on the same channel share one download of it, so a big game doesn't load the connection once per TV

### Fixed
- **Live TV**: missing on phones and narrow windows; it is now next to Browse and Downloads
- **Mini player**: no longer disappears behind a fullscreen game or app when clicked, and stays above it
- **Mini player**: Back to Catalog opens the video in Catalog when another page was opened meanwhile (it used to just close)
- **Mini player**: starts at the exact spot, even in the end credits (it used to start the film over)
- **Mini player**: captions sit at the bottom instead of the middle
- **Skips**: Chernobyl no longer has false intros (its title card was marked as one)
- **Skips**: no recap or intro taken from another cut of the episode (another country's version, say)
- **Subtitles**: ones carried on from the last episode that don't match are swapped for ones that do
- **Subtitles**: ones carried on to the next episode stay in the same language (a file named alike in German could go on)
- **Subtitles**: switching subtitles quickly shows the last one picked, timed afresh
- **Subtitles**: captions on in one episode stay on in the next, even when no file from the same release is found
- **Live TV**: no longer shows 0 games for a while after Catalog was closed for a day
- **Player**: an anime watched in Japanese no longer switches to the dub on an episode whose file has both
- **Subtitles**: the delay buttons' hints said the opposite of what they do
- **Mini player**: the picture handed over from the big player goes as soon as the video is ready, even paused
- **Player**: the progress bar's preview pictures match the copy playing (another cut's pictures showed before)
- **Library**: rewatching a show finished before episodes were kept marks it Rewatching, and counts the rewatch at the end
- **Player**: when a source's server is missing part of a video, the episode's other copy (same language, no subtitles in the picture) plays on from the same spot instead of buffering forever
- **Player**: the mouse pointer hides with the controls in fullscreen
- **Skips**: a copy the same length as another of the episode gets its intro and credits at once (Movy's credits were missing)
- **Player**: quality never drops by itself when part of a video fails to load; it stays on the quality picked (TVs and Roku too)
- **TV**: videos coming through the computer (Movy, 7Movies, Aniwave) load several parts at once over Wi-Fi, so heavier copies stop buffering
- **Player**: "Keeps stopping to load" only offers another source once that source has the episode

## 3.7.0 — 2026-10-27 — Downloads, Rewatching and Caught up, and faster Showbox starts

### New
- **Downloads**: download a film, episode or replay from the player to watch without the internet; pick its quality (720p and up) and its captions
- **Downloads**: captions auto-time on a download too, with no internet
- **Downloads**: a Downloads page to play them, delete them, or save one onto a phone (an iPhone keeps it in the Files app)
- **Downloads**: never from Showbox, so Febbox's daily allowance isn't used up; while Showbox plays, the same episode comes from 7Movies or Movy
- **Live TV**: opening a game that hasn't started shows when it starts, with Watch the channel now and Save; it plays by itself when the game begins (Roku: OK opens the game's box)
- **Library**: two new statuses: Rewatching, and Caught up (seen every episode out so far, more still coming)
- **Library**: starting a finished show again marks it Rewatching; finishing the latest episode of a show still airing marks it Caught up; finishing a rewatch counts it
- **Watch**: films still in cinemas can be watched when a source has them, with a note that copies are likely recorded in a cinema

### Improved
- **Player**: Showbox videos start much faster when Febbox's player page is slow to answer (a film that took 24 s now takes about 4)
- **Player**: a show keeps to the source you watch it on; another source only takes over when yours fails or takes over 15 s
- **Player**: auto-skip skips recaps too (computer, Fire TV and Roku)
- **TV**: Up from the progress bar goes to Skip Intro, Skip Recap or Next Episode when one is showing
- **Live TV**: the schedule and channels are kept, so they still show when the site can't be reached for a while

### Fixed
- **Live TV**: Schedule and Channels showing 0 on a computer that couldn't reach the site; it's now also asked through Catalog's own browser
- **Live TV**: two channels being looked up at the same time could both fail to play

## 3.6.0 — 2026-10-26 — Live TV and replays, more Showbox accounts, and Roku

### New
- **Live TV**: today's and tomorrow's games by sport (football, basketball, soccer, hockey and more), with the channels showing each; about 900 channels; plays on the computer, phone and TVs while Catalog runs on the computer
- **Live TV**: search games, teams, leagues and channels; save a game or channel to watch later; Watched lately
- **Live TV**: plays in Catalog's own player, like everything else; switch to another channel showing the same game from it
- **Live TV**: turn on the captions a channel carries (most American channels have them)
- **Live TV**: Replays of past games: NFL, college football, NBA, WNBA and soccer, in Catalog's player with no ads, and a choice of versions
- **Live TV**: right-click a game or channel to watch, save, or see more of that sport
- **Showbox**: add more Febbox accounts in Settings → Services; each video uses the one with the most HD left today, so several TVs can watch without dropping to 360p
- **Live TV**: games show both teams' logos on their colors (or the sport's picture), on the computer, TVs and Roku
- **Live TV**: pick the sports Live TV shows the first time; only those show, and + changes them
- **Live TV**: live scores on games, refreshed every minute; a finished game leaves On now
- **Live TV**: favorite teams (right-click a game, or the menu button on a TV); their games come first, under Your teams
- **Live TV**: one click plays a game on its best channel, learned from what played well; the TV's menu button lists the others
- **Live TV**: TV shows (Jeopardy!, Family Feud, SNL, late-night shows) have their own section, each with the show's own picture
- **Roku**: a Catalog app for Roku TVs, laid out like the Fire TV one (menu, Home, Movies, TV Shows, Anime, My Library, Live TV and replays, Search, Settings), installed in developer mode

### Improved
- **Player**: keeps up better on a busy connection (a big download running): more of a Showbox video is fetched at once while it's coming in slowly
- **TV**: auto-timing works on 7Movies and Movy, and the TV runs lighter with subtitles on
- **TV**: only one menu is open at a time (sources, settings, subtitles), and Back closes it instead of leaving the episode
- **Player**: 7Movies and Movy episodes download onto the computer as they play, far ahead of where you are, so their slow moments don't stop the video (on TVs too)
- **Player**: the next 7Movies or Movy episode downloads while you watch, so it starts straight away
- **Player**: the progress bar shows, in a lighter shade, how much of a 7Movies or Movy episode the computer has downloaded
- **Live TV**: a channel that won't play on one of the site's servers tries the next
- **Settings → Storage**: shows the episodes downloaded ahead, with its own limit (20 GB unless changed); a watched episode's download goes a few minutes after it ends
- **Player**: playback stats show how much of the episode the computer has downloaded
- **TV**: on Live TV the sport picked is highlighted
- **Player**: "Keeps stopping to load" offers to play the same spot from another source
- **Live TV**: Channels starts on your country from Where to watch (Settings → Services); search still finds every country
- **Live TV**: only games shown in your country (Where to watch), with Other countries to see the rest
- **Live TV:** and **Replays**: open straight away, kept ready in the background
- **Replays**: a condensed game is only played when the full one isn't ready yet, and says so (on its card too)
- **Replays**: only the versions that play are listed, named for what they are (Full game or Condensed, and the site)
- **Replays**: a game that can't be played yet isn't listed until it can
- **Replays**: pick up where you left off, from Continue Watching too
- **Live TV**: Recently watched: the replays (how far you got) and channels you watched lately
- **Player**: auto-timing fits films with quiet talking under loud sound (Hurt Locker), and never undoes a timing that's been fitting
- **Player**: "Rate it" asks after you leave the player, not over the end of the film
- **Live TV**: the caption delay you set is kept for the next game
- **TV**: Replays show each game's picture
- **Player**: 7Movies' HEVC copy downloads onto the computer ahead too
- **Mini player**: every control the big player has: volume, subtitles and their timing, settings, the copy playing
- **Settings → Playback**: a video going back by itself is noted, with what happened just before
- **Settings → Playback**: each stop says how long it lasted, what the player was waiting for, whether the picture kept up, and what happened just before
- **Settings → Playback**: switching source, episode or quality no longer counts as a stop

### Fixed
- **Player**: an anime's dual-language copy is picked again, so the dub you were watching comes back
- **Player**: Skip Credits covers the whole ending song when the databases know it, not just the part two episodes share
- **Live TV**: Back from a game or replay goes back to Live TV, not the search
- **Replays**: open on a loading screen, not the search page first
- **Replays**: Dailymotion copies play again
- **7Movies**: the HEVC copy no longer freezes the picture for a few seconds while the sound goes on (its faulty frame times are mended)
- **Player**: a gap in a copy's picture is skipped instead of a still picture over the sound
- **7Movies**: the HEVC copy plays smoothly, with no stutter every few seconds (its frames were shown out of order)
- **7Movies**: no skip where the part loaded after a jump meets the part loaded before it
- **Player**: auto-timing no longer flips the subtitles back and forth between two delays

## 3.5.0 — 2026-10-24 — Rate it, mini player, and fewer stops

### New
- **Your library**: rating, status, favourite, times watched and the episode you're on change with one click on a title's page, no Edit and Save
- **Your library**: "Season reached" and "Episode reached" are dropdowns that fit the show's own seasons and episodes
- **Player**: when you finish a film, or a series' last episode, you can rate it right there
- **Mini player**: a small Catalog window that stays on top in the corner, with its own buttons and nothing dimmed; Catalog carries on where it got to (on the computer)
- **Mini player**: previous and next episode buttons, and it stays open from one episode to the next

### Improved
- **Your library**: the edit page is tidier, with only what isn't on the title's page under "More details"
- **Continue Watching**: once most of an episode is watched, the card moves on to the next one, "Up next", even if you stop during the credits
- **Player**: the Showbox copy you pick for a show (both languages, or Japanese only) is picked again for its next episodes
- **Player**: when the Showbox copy is slow to start, Showbox's other copy is tried before another source, and a copy with subtitles in the picture only plays if nothing else answers
- **Settings → Playback**: each stop shows how far ahead the picture and the sound each were

### Fixed
- **Player**: Showbox videos that come as a single file play with sound, and show their length after the previous episode
- **Player**: a video piece that failed to download no longer stops the video from loading until it stalls
- **Player**: when an episode has two copies in the same quality, the bigger one plays, rather than whichever Febbox lists first
- **Continue Watching**: an episode ticked as watched by hand goes on to the next one, instead of playing again from the start and losing its tick
- **Player**: an episode you pick plays, even one already watched, rather than sometimes jumping on to the next
- **Player**: signing in to Showbox with another account no longer keeps the last account's used-up daily limit and 360p links
- **Library**: pointing at a studio or tag on a title's page no longer filters your library by it
- **Library**: titles finished in the evening are dated that day, not the next

## 3.4.2 — 2026-10-23 — Moving Catalog to your account

### New
- **Updates**: Catalog installed for all users can move itself to just your account (Settings → Updates), so updates install by themselves; the library, profiles and TVs stay as they are

### Improved
- **Player**: an episode only 7Movies or Movy have starts looking for its link as soon as you point at Watch (Movy can take 20 s)

### Fixed
- **Player**: a source that can't play the episode says so in a passing message while the one playing carries on, instead of a red line that never goes
- **Player**: the stream info is about the copy that's playing, not one tried before it

## 3.4.1 — 2026-10-23 — Subtitles that fit, and fewer dead ends

### Improved
- **Player**: when Febbox's daily HD allowance is used up, it says so and roughly when it resets, and plays another source's HD copy straight away until then
- **Player**: "Keeps stopping to load" has a Show details button, for a photo of what's slow (on the TV too)
- **Subtitles**: the ones made for the version of the film that's playing come first (Deadpool 2's cinema version and its Super Duper Cut)
- **Films**: a film only in cinemas says "In cinemas" instead of offering Watch, and no source is searched for it

### Fixed
- **Player**: auto-skip no longer skips an ending or intro with the story still going on over it, and the TV waits for the end of it before the next episode
- **Player**: Showbox files are no longer remembered as "360p only" because Febbox's daily allowance ran out
- **Player**: while another episode loads, the one before is hidden and can't be played under the new one's name
- **Player**: picking a source while an episode is still loading switches to it straight away
- **Episodes**: a new episode is listed once it has aired in the US, not from the morning of its air date (SVU S28E3 played another episode)
- **Showbox**: a wrong Febbox password no longer shows as "Logged in"
- **Subtitles**: when OpenSubtitles stops a connection's downloads for the day, its subtitles come through Stremio's copy of it instead of saying they're unavailable

## 3.4.0 — 2026-10-22 — New episodes in Continue Watching

### New
- **Continue Watching**: a show you've caught up with comes back when a new episode can be played, marked "New episode" (on the TV too); the mark can be dismissed
- **Settings**: a background picture behind every page (Personalization → Background), with Dim and Blur

### Improved
- **Player**: Skip Intro and Skip Credits work on every source now (7Movies, Movy, Aniwave), not only Showbox, on the TV too
- **Player**: intro and credits times also come from Anime Skip and IntroDB, which cover many shows AniSkip doesn't (Dungeon Meshi, Bleach, SVU)
- **Player**: a source that's slow to answer no longer holds an episode up: after 5 seconds another copy in the same language plays
- **Player**: another episode can be picked while one is still loading
- **Player**: on Japanese audio, English subtitles made for the Japanese release come first and turn on by themselves; on the dub, English CC comes first
- **Continue Watching**: a show only leaves when you've watched its last episode out, or remove it — not because it's marked completed
- **Player**: marking episodes watched also moves the show's "episode reached" forward
- **Player**: auto-timing starts listening as soon as the video plays, so subtitles are usually timed the moment they're turned on

### Fixed
- **Player**: picking another episode stops the one playing at once; it used to play on under the new episode's name, and its place could be saved as the new episode's
- **Player**: when the picture freezes while the sound plays on, it's put right by itself (and noted in Settings → Playback)
- **Showbox**: shows had no Showbox episodes after Febbox changed how it lists folders
- **Player**: when a copy won't play, it no longer switches to the English dub by itself (only when the dub is all there is, and it says so)
- **Player**: Next Episode starts at once on 7Movies and Movy too (their next link is fetched ahead)
- **Player**: "Video failed to load" no longer sticks on 7Movies and Movy; a fresh link is fetched instead
- **Player**: "These subtitles don't match" waits until enough has been heard, so it no longer shows for subtitles that fit
- **Player**: auto-timing no longer moves subtitles on too little evidence, and puts them back if they turn out not to fit (Venom 2 was moved 22 s)
- **Player**: subtitles made for cinema recordings (CAM, TS) are listed last, as they're timed to another version of the film
- **Player**: more subtitle adverts and credits are removed (getray.app, tryray.app, explosiveskull, "Captioned by…", "Subtitles by…" and others)
- **Player**: real lines that looked like adverts are kept ("The Central Park Zoo proudly presents", "Awww..")
- **Subtitles**: when OpenSubtitles says the day's download limit is reached, it's left alone for a few hours instead of asked again
- **Player**: subtitles picked to go on by themselves for Japanese audio no longer go on for the dub too
- **Player**: subtitle files that came scrambled (lines of random letters) are skipped, and another English track is used
- **Player**: in full screen, the top bar stays up while moving from the cast or episode list to its button

## 3.3.0 — 2026-10-20 — More like this, faster starts, less buffering, and hands-free updates

### New
- **Titles**: More like this under every film, show and anime (and on the TV), matched on taste, topic, genre, director and series together; watched ones are marked
- **Titles**: a Show watched switch beside More like this hides what you've seen, and Show more at the end of the row adds more
- **Titles**: right-click a More like this poster to watch it, open it, or add it to the library
- **Player**: Playback stats (in the player's settings) show how fast each piece is arriving, from which server, how much is loaded ahead, and what else is downloading
- **Settings**: Playback lists every time a video stopped to load — on this computer or a TV watching through it — with those numbers and a best guess at why

### Improved
- **Player**: videos start sooner: a title's page starts finding the video a moment after it opens (as does the TV's highlight resting on Play or an episode), and a show's episode link is fetched while the rest is still loading
- **Titles**: More like this shows up sooner: it starts as a title's page opens, and is kept for a month once worked out
- **Titles**: More like this marks anime you've watched or are watching too, and shows each anime once rather than once per season (Frieren)
- **Subtitles**: SubDL taken out of Services: one key fewer, and subtitles come from OpenSubtitles and Addic7ed as before
- **Updates**: install by themselves with no click needed — at night, or once one has waited 6 hours, whenever nothing has played for half an hour (on unless turned off in Settings → Updates)
- **TV**: after Catalog updates, the TV shows Reload (and reloads by itself if the remote isn't touched for 10 minutes), so the TV app never needs force-stopping

### Fixed
- **Player**: Showbox videos start several seconds sooner in the app: it reads Febbox's new player page straight away instead of waiting on a hidden window first (Primetime took 12 seconds)
- **Player**: Showbox videos that loaded forever play again: Febbox changed its player page, and Catalog picked an old sample link out of it instead of the real one
- **App**: closing Catalog closes it completely, even while it's looking something up in the background — opening it again no longer shows "Object has been destroyed"
- **Player**: less stopping to load when a site's servers are busy (evenings): the next pieces of the video are fetched ahead, three at a time instead of one, on every source — by the player for Showbox, by the computer for 7Movies, Aniwave and Movy
- **Player**: a video piece the site doesn't answer for is asked for again after 4 seconds, instead of the video waiting up to 30 seconds or more (one SVU piece took 53 seconds)
- **Player**: the progress-bar pictures no longer download sound they never use (half their downloads)
- **Player**: Movy videos no longer have pieces refused when the progress-bar pictures are being made
- **Subtitles**: captions that showed nothing (Madagascar) work again: when OpenSubtitles sent back an error page instead of the file, Catalog kept it as the subtitles; now it's thrown away, the next file is tried, and picking one that can't be loaded says so
- **Subtitles**: captions come back on when an English film is resumed (Madagascar 2) — only anime in English leaves plain subtitles off
- **Subtitles**: another advert taken out of captions ("Watch Online Movies and Series for FREE")
- **Player**: the settings gear lights up while its menu is open, like the other buttons

## 3.2.0 — 2026-10-17 — Movy, smoother 7Movies on TVs, and Mac updates without Terminal

### New
- **Player**: Movy as a fourth source, mostly for older films the other sources don't have, up to 1080p (found by the computer Catalog runs on, so TVs get it too)
- **Updates**: on a Mac, Catalog downloads and installs its updates itself, with no Terminal step (from this version on)

### Improved
- **Watch**: while it checks whether something can be watched, each site shows under the button as it's looked through (Showbox, 7Movies, Aniwave, Movy), all at once; Watch appears the moment one has it, and the row stays to show which sites do
- **Player**: when Showbox doesn't have something, every other source is asked at once instead of one after another

### Fixed
- **Player**: 7Movies episodes that kept stopping to load on a TV (SVU's newest) play smoothly: their long video pieces come in short parts (and if that ever gets stuck, the video goes back to whole pieces by itself)
- **Player**: a TV on slow Wi-Fi no longer has video pieces cut off partway and downloaded again
- **TV**: the top bar in the player hides again while watching
- **TV**: a show's page opens with all its seasons (all of Bleach's) straight away, kept from last time, instead of only after opening an episode

## 3.1.0 — 2026-10-17 — Whole-episode subtitle timing, Skip Intro for more shows, and right-click to paste

### New
- **Player**: Skip Intro and Skip Credits for episodes AniSkip doesn't have, found by comparing the episode's sound with the next one's
- **Library**: search finds anime by either name ("Dungeon Meshi" finds Delicious in Dungeon), and films by their original titles
- **Subtitles**: Bold in the captions menu's Look
- **Player**: the copy you pick (Aniwave with subtitles in the picture, say) stays picked for the show's next episodes
- **Typing**: right-click in any text box for Cut, Copy, Paste, Select All, Undo and Redo, and right-click selected text to copy it (desktop app)
- **Notes**: lists as in Google Docs: "- " or "1. " at the start of a line starts one, Enter goes on to the next bullet or number, Enter on an empty one ends it, Tab and Shift+Tab move an item in and out; lists typed out by hand carry on numbering too

### Improved
- **Subtitles**: auto-timing is on to start with, hears the whole episode at once (about 20 seconds) instead of waiting minutes, and times each part on its own, so a break cut differently no longer throws it off
- **Subtitles**: Reset goes back to auto-timing's delay after moving it by hand
- **Subtitles**: auto-timing works on every source (Aniwave, 7Movies, Showbox's low-quality copies) from the sound the player downloads anyway, nothing extra
- **Subtitles**: auto-timing spots subtitles made for another speed (DVD subtitles that drift further off as a film goes on) and stretches them to fit
- **Subtitles**: an episode heard once is remembered, so watching it again (or on another screen) is timed straight away
- **Subtitles**: switching subtitles with auto-timing on re-times them straight away
- **Subtitles**: when the subtitles Catalog picked by itself don't match the video, it switches to ones that do (with auto-timing on)
- **Player**: when a video keeps stopping to load, asks whether to try a fresh link, drop to a lower quality, or keep loading
- **Player**: a Showbox file that only comes in 360p plays from another source's HD copy instead, and says so
- **Player**: anime plays in Japanese to start with (the dub once you've picked it); films with a Japanese dub don't
- **Watch**: the availability check answers within about 12 seconds, and a slow "no" turns into ▶ Watch if the title shows up a moment later
- **Player**: Skip Intro goes away as the intro ends, not several seconds after
- **Subtitles**: the captions menu lists five files to start with, with Show more for the rest
- **Subtitles**: captions turned off for a show stay off for it, and never come on over subtitles in the picture
- **TV**: Up from the player's buttons highlights the progress bar, where left and right skip 10 seconds
- **TV**: auto-timing works on the TV (the computer hears the episode for it)
- **TV**: Skip Intro takes the highlight when it appears, so OK skips
- **TV**: Auto-skip is on to start with, and works for shows AniSkip doesn't know (the computer finds the intro)
- **Notes**: deleting a page that was never written on goes for good, instead of into Recently deleted
- **Player**: a film watched to the end is marked completed (added to the library if it isn't there), as a show is when its last episode ends; only when most of it actually played, so skipping to the end doesn't count (with Autosync on)

### Fixed
- **Subtitles**: AnimeTosho no longer offers another show's subtitles (Thousand-Year Blood War's for Bleach)
- **Subtitles**: subtitle sites' adverts and credits ("Watch Online Movies and Series for FREE www.osdb.link", "Support us and become VIP member") are taken out, without moving the rest
- **Febbox**: signing in with an email code no longer gets covered by a debug screen halfway through
- **Player (Mac)**: menus no longer vanish while subtitles are showing
- **Watch**: no longer freezes on "Searching…" for some titles
- **Showbox**: files no longer vanish when Febbox is refusing for a moment (Spider-Man: Brand New Day): the last list it gave is used, or another source plays and Showbox's files join when Febbox allows
- **Showbox**: Catalog asks Febbox far less often (folders two at a time, recent answers reused), so it's refused much less
- **7Movies**: its HD copies play again (they'd moved to a server Catalog wouldn't fetch from): Law & Order: SVU S28E2, Madagascar
- **Sidebar**: the Continue Watching count goes down as soon as something is taken off it
- **Where to watch**: no longer stuck on "Checking…" when a service is listed twice (Astro Boy)

## 3.0.7 — 2026-10-12 — Browse without AniList, a sidebar, auto-timing for subtitles, and a much smaller library file

### New
- **Sidebar**: every part of the library, Browse and Settings in a sidebar on every page, with the layout wide; it's the new look, and Settings → Personalization → Layout turns either back (the library's tabs show again without the sidebar)
- **Storage**: Settings → Storage shows what Catalog keeps to load faster, lets you choose how much (100 MB to 2 GB, each kind with its own share so none crowds out the rest), and clears it
- **Subtitles**: "Auto-timing" in the captions menu (off to start) listens to the episode and moves subtitles that are early or late to match the talking, and keeps following them if they jump
- **Where to watch**: each service shows its name and opens it, searching for the title

### Improved
- **Library**: a title's page has the big Watch button under the scores, the same as from Browse
- **Library**: the tabs have their own icons instead of emoji
- **Library**: the sidebar's sections are the library's tabs, with their counts: drag to move them, right-click to hide one, "…" to bring hidden ones back
- **Library**: Friends, Watch list and Notes no longer show the "Watched … of …" boxes
- **Posters**: sharper on high-resolution and scaled screens (a bigger copy is used where the screen needs it)
- **Anime**: titles added from AniList move to TMDB's copy by themselves (your ratings, notes and progress stay), so Skip Intro, cast and voice actors no longer need AniList either; Skip Intro's lookups come from Kitsu
- **Library file**: subtitle files kept with fonts and animated song lyrics inside are slimmed (one was 32 MB, now 235 KB), and the space is given back: the library went from 190 MB to under 10 MB
- **Subtitles**
  - Every episode of a long show finds its subtitles: only the first hundred of the show's were looked through before (Bleach went from 2 English to 4, and other languages)
  - Long anime numbered differently by the player (Bleach S6E13 is episode 122) are searched under both numbers
  - Subtitles that run on well past the end of the video (made for a different copy, so they drift) are passed over for one that fits
- **Browse**
  - Titles open and go back in a couple of seconds at most; the IMDb and Rotten Tomatoes scores held them up for as long as fifteen
  - "Show more" asks for its pages together, and says so if they don't come, instead of spinning or saying that's everything
  - Trending actors are the stars of what's trending this week, not TMDB's list (which had people from two 1998 films at the top)
  - Anime comes from TMDB, like films and TV, so Browse and search no longer wait on AniList (which turns Catalog away after thirty questions a minute); ecchi is still left out

### Fixed
- **Subtitles**: one-episode specials like One Piece Heroines play as films and find their subtitles (they had none), wherever they're played from: the library, Browse, people's pages, a friend's list, the TV
- **Browse**: no Watch for something that isn't out yet (VisionQuest), and adding something whose release date is still to come always makes it "Want to watch", however it's added
- **People**: anime voice actors show the other anime they're in again (AniList changed how it answers, and every one had nothing)
- **People**: an actor's page no longer says 404 while AniList is busy; their other roles are kept for a week
- **People**: back from an actor opened in Browse's Actors goes back there, not to the library, however many titles and actors you went through

## 3.0.6 — 2026-10-11 — Subtitles your way

### New
- **Subtitles**: choose how they look in the captions menu — with or without the dark box, and four sizes

### Improved
- **TV**: no "Upload subtitle file", since there's no file to pick on a TV

## 3.0.5 — 2026-10-11 — Night updates, family-friendly browsing and Bleach's seasons on the TV

### New
- **Updates:** can install by themselves at night (off unless turned on; 4 AM, or another hour): Settings → Updates, or Updates on the TV

### Improved
- Catalog looks for updates every four hours while it's open, not only when it starts
- Browsing anime leaves out ecchi (suggestive) shows; searching still finds them
- **TV**: subtitle timing (sooner or later, half a second at a time) at the top of the captions menu

### Fixed
- **TV**
  - OK sometimes brought up the buttons instead of pausing, and they wouldn't go away
  - A show the player splits into its own seasons (Bleach: 18) shows those seasons and episodes on its page, not TMDB's two

## 3.0.4 — 2026-10-11 — Faster resuming, previews and a better TV

### Improved
- **Player**
  - Resuming starts loading right where you left off, in the quality that plays: no waiting for the start to load first
  - The progress-bar preview works like a streaming app's: pictures across the whole video are gathered while it plays, so moving along the bar shows one at once
  - Dragging along the progress bar or fast-forwarding marks where you were, with its time
  - Preview pictures are kept, so a video opened again shows them from the first second; the poster shows until there's one
  - The computer gets the next episode's pictures ready, and makes them for whatever a TV is playing
  - On the TV, fast-forward shows the picture of where it's got to
- Settings → Watch on TV says plainly that the TV layout is only for the TV app
- **TV**
  - "Who's watching?" every time the TV app opens, and again after it's been left for half an hour (TV app 1.3)
  - Watch again on Home, and rows by kind (Comedy, Drama, Romance…) in Movies, TV Shows and Anime
  - The menu button (☰) on a poster: mark it watched, remove it, take it off Continue Watching, add it to My List
  - Updates in Settings: which Catalog this is, check for and install updates, what's new
  - Continue Watching opens the show's page (Resume and its episodes) instead of playing straight away
  - Back on Home opens the menu even on the old TV app
  - Sharper big pictures behind the title
  - With the menu open, the whole screen dims (it was a dark box in the middle)
  - Settings has a gear
  - Holding an arrow moves along a row as it goes, not only after letting go
- A title's page opens even when AniList is busy (right after Catalog starts), from what was saved last time
- **Updates**
  - Installed "for all users" (Windows asks permission): the installer shows its window instead of failing unseen, and closing Catalog no longer tries
  - An update that didn't install says so, with a link to download it

## 3.0.3 — 2026-10-10 — 7Movies, episodes and the remote on the TV

### New
- **7Movies**, a second place to watch films and TV
  - Asked alongside Showbox for everything: its copies are in the file list for every film and episode
  - Plays what Showbox doesn't have, or hasn't got yet (Thor: Love and Thunder, the newest SVU)
  - When a copy won't play, the next source's is tried by itself
  - HEVC copies only on TVs and computers that can play them
- **TV**
  - A show's seasons and episodes on its page: pick one to start there
  - Fast-forward and rewind with one press; press again for faster, play/pause to stop
  - The Next Episode button counts down and is highlighted, so OK plays it at once

### Improved
- **TV**
  - Back on a menu screen opens the menu, then goes Home, instead of leaving Catalog
  - Captions on from the start for everything
  - Ten seconds into an anime's closing credits, the next episode starts
  - TV app 1.2 for Back and fast-forward (reinstall it once from Downloader)

### Fixed
- Every open page asked for updates hundreds of times a second
- **TV**
  - A highlighted poster no longer covers its name in My Library and Search
  - An episode that sticks in its last seconds moves on instead of starting again

## 3.0.2 — 2026-10-10 — TV layout and profiles

### New
- **TV layout:** on the Fire TV, like Netflix
  - Menu down the side: Search, Home, Movies, TV Shows, Anime, My Library
  - Rows of posters with a big banner about the highlighted one
  - One big, bright highlight that's easy to follow from the sofa
  - Its own on-screen keyboard for searching
  - Title screens with Resume, From the start and My List
- **Profiles:** on the TV: "Who's watching?" when the TV app opens
  - Everyone gets their own Continue Watching, episodes watched and My List
  - Add, rename, recolour or delete them from the picture at the top of the menu
  - The computer's own library stays the first profile's
- Number keys for the PIN on the TV
- Switch it on or off in Settings → Watch on TV, and preview it on the computer
- A picture of where you are when hovering or dragging the progress bar
- Rename a friend's catalog
- Finishing a film from a show's Specials marks the film watched (with Autosync)

### Improved
- **Player on the TV**
  - Only the buttons a remote needs
  - Autoplay and Autosync on from the start
  - The picture gets the whole screen; Episodes opens the list
- The TV app's icon is a plain pink tile (reinstall it once from Downloader)

### Fixed
- Older series found on Showbox (Law & Order: Special Victims Unit)
- A finished show leaves Continue Watching
- Reopening a finished last episode starts it from the beginning, not the end
- Episodes that arrive at 360p get a better-quality link

## 3.0.1 — 2026-10-10 — Official subtitles, films and fixes

### New
- **Subtitles**
  - Official English subtitles for anime, found automatically
  - English CC on the dub, following it word for word
  - Kept on your computer while you watch, for instant loading
  - Menu shows English only; add others from "More languages"
- **Anime**
  - OVAs, specials and films in the Specials tab, in release order
  - Anime films Showbox doesn't have play from Aniwave
  - Japanese audio with burned-in subtitles when there's no clean copy
- **Auto-skip:** in the player skips intros and end credits by itself
- A warning when Showbox isn't signed in or its sign-in has stopped working
- A renewed Showbox sign-in is picked up by itself
- Diagnostics lists slow or refused lookups to other sites

### Improved
- **Speed**
  - Next episode starts straight away, from Aniwave too
  - Subtitles in seconds, Browse at once, search no longer waits on AniList
- Library cards are tidier and line up: status, what they're sorted by and how far you've got
- Update history rewritten short, sorted into New, Improved and Fixed
- **Watch Progress:** folds watched episodes away
- The file button always says where the video comes from
- Search and Browse know a show is in your library from either site

### Fixed
- **Player**
  - Paused videos stay paused
  - Pausing after switching file no longer switches back
  - Your place shows inside intros and credits
  - Rewinding while paused moves the progress bar
  - Finishing an episode shows the next one in Continue Watching
  - Reopening a finished episode no longer resets it
- **Subtitles**
  - None switched on over the dub unless picked
  - Films get their own subtitles, not another film's
  - Blu-ray picture subtitles no longer show as blank
- **Episodes**
  - Seasons over 50 episodes list every episode
  - Long shows numbered properly (Black Clover)
  - Showbox hiccups no longer hide its files
- Watching an anime film opens the film, not the show
- Continue Watching posters from the right title

## 3.0.0 — 2026-10-09 — Catalog 3.0: a second source, dub captions, watch lists and TV

### New
- **Aniwave**
  - Second source for anime, in the same player and episode list
  - Plays on the computer, phone and TV
  - Shows Showbox doesn't have play straight from Aniwave
- **Player**
  - File button lists every copy and where it comes from
  - Accurate English dub captions (English CC)
  - Anime in Japanese starts with subtitles on
  - Autosync: adds the show, moves your episode on, marks it completed
  - "✓ Mark as completed" for anything not finished yet
  - Right-click an episode to mark it, everything before it, or a season watched
- **Watch lists**
  - Franchises in release order, with progress and Up next
  - Ready-made lists: MCU, Ultimate Marvel, Star Wars, DC Universe, Ultimate DC
  - Skip a title, show or hide extras, "↓ Jump to it"
- **Notes**
  - Search, tags, pins and sorting
  - Recently deleted (kept 7 days) and version history
  - Right-click a note to open, pin, tag or delete it
- **Library**
  - Hide, drag and reset the tabs
  - "⋯" buttons open the right-click options everywhere
  - Filters are remembered, even after closing
  - Stats as tiles, "↑ Back to top" on every list
- **Catalog on a Fire TV**, driven by the remote (Settings → Watch on TV)
- Episodes not out yet show greyed out with their air date

### Improved
- **Search and Browse**
  - One card per anime; its seasons, OVAs and specials fold into it
  - The main series comes before its later seasons
  - No stalling when AniList is busy
- **Seasons**
  - Shows Showbox splits in two are one list (JoJo's Steel Ball Run)
  - Anime parts with their own names are seasons of one show
  - Seasons added one by one in your library are merged (backed up first)
  - Episode names for shows TMDB counts as one long season
- **Player**
  - The picture fills the screen, under a top bar that hides
  - Watch button turns green much sooner
  - Autoplay waits for the very last frame
  - A closed episode list stays closed
- More English subtitles from SubDL
- Library, Notes and Watch list share one header
- A thin bar shows while a page loads
- Catalog's own confirm box for deleting
- "Not available" instead of "Not on Showbox"

### Fixed
- **Subtitles**
  - Season packs give the episode you're on, not episode 1
  - An episode's subtitle list no longer comes up empty
- **Continue Watching**
  - Posters for shows that had none
  - Removing a show keeps its watched episodes
  - Text lines up on every card
- JoJo's Bizarre Adventure is found on Showbox
- Notes keep their last keystrokes and move to the top right away
- Catalog reopens after updating
- A title page says when AniList is busy, not "Nothing found"
- Anime series are labelled Anime, not "TV Short" or "ONA"
- Quality labels no longer crowd the episode names

## 2.1.10 — 2026-10-05 — Skip Intro and smoother playback

### New
- **Skip Intro and Skip Recap:** for anime, with intros marked on the progress bar
- **Next episode:** button in the player
- Bigger subtitle delay steps (±0.5s and ±5s)

### Improved
- **Speed**
  - Continue Watching starts loading when you hover a card
  - Shows are remembered between sessions
  - The next episode loads ahead
  - Resuming no longer loads episode 1 first
- Lighter on the network while watching

### Fixed
- **Player**
  - Stalled videos get a fresh link, then show Retry instead of spinning
  - Error messages show below the top bar
  - The cursor hides properly in fullscreen
- **Subtitles**
  - Tags like `\an8` no longer show in the text
  - Lines meant for the top appear there; overlapping lines show together

## 2.1.9 — 2026-10-04 — Better search and Browse

### New
- Remove from library anywhere, by right-click or the × on a poster
- Release notes have titles
- "TV Series" tab in Browse

### Improved
- **Search and Browse**
  - Results rank by popularity
  - Obscure titles filtered out of trending and popular
  - Anime keeps going on "Show more"
  - Anime filters (year, sort, genre) work
  - Filters load faster
  - Actors moved into Browse
- **Watch**
  - Matches the year and sequel number strictly
  - Season and part titles open at the right season
  - Unavailable titles say so
- Friends page remembers where you were
- Posters load faster
- The cursor hides in fullscreen

### Fixed
- Error pages have a back button
- Newest first no longer shows empty shelves
- The actors page works again
- Anime films stay out of the Films tab
- Anime years show properly
- Browse survives AniList slowing it down

## 2.1.8 — 2026-10-03 — Stats and spacing

### Improved
- Library stats are easier to read

## 2.1.7 — 2026-10-03 — Browse overhaul and HEVC fix

### New
- **Friends tab:** in your library, from a friend's shared catalog
- "+ Add" and "Watchlist" on hover in Browse
- Back to top button in Browse

### Improved
- **Browse**
  - Whole cards are clickable
  - Remembers your scroll and what you expanded
  - 60 titles per shelf and per "Show more"
  - "All time" shows real classics
  - Search forgives spaces and finds longer titles
  - Filters grouped in one dropdown
- **Library**
  - Stats show watched vs total per category
  - Year range moved into the Filter panel
- **Title pages**
  - Adding keeps you on the page
  - Watch button checks first, and says when it's not available
- Settings save as you change them
- Episode list scrolls to where you are
- Anime sorted under Anime everywhere, existing entries included

### Fixed
- 4K HEVC files play instead of failing
- Watch no longer opens a different title ("Peace" ≠ "War and Peace")
- Right-click menus stay on screen
- Unreleased films no longer show in Browse
- File errors show clearly over the video
- The filter dropdown stays open while selecting text
- Music and specials no longer outrank films and series

## 2.1.6 — 2026-10-02 — Continue Watching and player fixes

### New
- **Autoplay:** the next episode
- Watched button in the player for "want to watch" films
- Mac: right-click → Open, and a fix-quarantine button

### Improved
- **Player**
  - Five minutes buffered ahead
  - Switching quality is instant and prepared ahead
  - Episode list follows the playing episode
  - Finished episodes resume on the next one
- **Continue Watching:** keeps a show until it's finished, with "Up next"
- Smoother updates with a clear restart message
- Better search results ("jojo")
- Undo in Notes goes one step at a time

### Fixed
- **Player**
  - Seeking no longer snaps back
  - Arrow-key seeking doesn't build up lag
  - Smooth while another app is focused
  - Fresh link after a long pause, no endless loading
  - A file that won't play reverts instead of loading forever
- Continue Watching no longer breaks on bad data
- Typing in the library search keeps every letter

## 2.1.5 — 2026-09-27 — Black screen fix and PiP subtitles

### New
- Subtitles in picture-in-picture
- Fit / Fill for ultrawide screens
- Right-click menu in Browse

### Improved
- Smoother playback on large files
- Snappier seeking

### Fixed
- A black screen now says what went wrong
- The Watch search bar keeps every letter
- Watched episodes stay green
- Nearly finished episodes stay in Continue Watching

## 2.1.4 — 2026-09-26 — Subtitle improvements

### New
- Addic7ed subtitles for TV shows

### Improved
- The captions button shows which subtitle is on
- "Wrong one?" moved to Settings

## 2.1.3 — 2026-09-26 — Cleaner player UI

### Improved
- Files in a dropdown, highest quality picked first
- Hover a subtitle to see its full name
- Tidier player bar

### Fixed
- Subtitles for other episodes are filtered out

## 2.1.2 — 2026-09-26 — Full quality streams

### New
- **SubDL subtitles:** (with a free key), labelled by source
- Resolution picker and stream info in the player
- Watched episodes marked with a green dot

### Improved
- **Player**
  - Full-quality streams, not the 360p preview
  - 10–15 seconds faster to load
  - Switching file keeps playing until the new one is ready
  - Every file listed, even at the same quality
- **Continue Watching**
  - Shows the next episode after one is finished
  - Catches short visits
  - Stays on the Notes page
- More subtitles found for anime
- Library search forgives punctuation ("Xmen", "rezero")

### Fixed
- Watched episodes are remembered
- Continue Watching posters for near-matching titles
- Subtitles on iPhone fullscreen, not doubled on desktop
- The progress bar resets between episodes
- Skipping to the end shows the last frame
- Buffering retries by itself
- Note image resize handle stays put
- Mac update errors are readable

## 2.1.1 — 2026-09-24 — Subtitle search and player polish

### New
- **Continue Watching:** tab with posters, progress and time left
- **Player**
  - Next Episode button near the end
  - Watched episodes highlighted
  - Sync progress and quick-add to library
  - Cast for each episode
- Right-click menu on library entries

### Improved
- Subtitles carry over to the next episode, delay included
- Fuzzier search in Browse
- Watch progress grouped by title
- Fullscreen keeps the top bar while your mouse is on it
- Loading screen says what it's doing
- Repeat loads in under a second

### Fixed
- Expired streams recover after a long pause
- Wrong cast is corrected automatically
- Anime no longer under "Series" in Browse

## 2.1.0 — 2026-09-21 — Wide layout and better search

### New
- Wide layout option
- Fullscreen hides Catalog's own bars

### Improved
- Showbox search finds more titles
- Exact title matches preferred
- About 60 trending actors, opening inside the app
- Adding to library defaults to Completed

### Fixed
- Episode lists for shows like The 100 and The Pitt

## 2.0.0 — 2026-09-20 — Built-in player

### New
- **Built-in player**
  - ▶ Watch plays inside Catalog
  - Volume up to 200%, picture in picture, keyboard shortcuts
  - Quality picker and episode list with names
  - Subtitles from OpenSubtitles, with delay and upload
  - Your place is saved
  - "Wrong show?" to pick again
  - Cast in the player
- Trending actors
- Watch elsewhere (Miruro, CineJoy)
- Theme picker, including Black (OLED)
- Collapsible update history

## 1.7.0 — 2026-09-17 — Infinite browse

### New
- "Show more" on every Browse shelf
- Trending now / All time

## 1.6.1 — 2026-09-16 — Update fixes

### Fixed
- Update notices show behind a PIN
- Updates no longer report failure while working
- Installing an update says so

## 1.6.0 — 2026-09-16 — Browse and where to watch

### New
- **Browse**: trending titles with synopsis, cast and scores
- **Where to watch:** in your country
- Sort, filter and add from a shared catalog

## 1.5.0 — 2026-09-16 — Better updates

### New
- Library link on every page
- Progress shown while details fill in

### Fixed
- Updates install properly

## 1.4.0 — 2026-09-16 — Clickable actors

### New
- Every actor is clickable
- Personalization settings
- Dots on Services and Updates when they need you

### Improved
- Runtimes, box office and scores fill in by themselves

## 1.3.0 — 2026-09-16 — Sorting that works

### New
- The sorted-by value shows on each card
- Update notices with "Not now" and "Don't ask again"

### Fixed
- Sorting by Longest

## 1.2.2 — 2026-09-16 — Automatic updates fixed

### Fixed
- Automatic updates, which had never worked

## 1.2.1 — 2026-09-16

### Fixed
- Updates stuck at "Waiting for Catalog to close"

## 1.2.0 — 2026-09-16 — In-app update progress

### New
- Update progress inside the app
- Settings → Updates lists what changed

## 1.1.0 — 2026-09-16 — Sharing and scores

### New
- Sort by IMDb, Rotten Tomatoes, Metacritic or box office
- Share your catalog with a friend
- Lock a note behind your PIN

### Improved
- Better cast lists for series

### Fixed
- Save as PDF

## 1.0.1 — 2026-09-15

### New
- IMDb, Rotten Tomatoes, Metacritic, age rating, awards and box office

## 1.0.0 — 2026-09-15

### New
- First release
