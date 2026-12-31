# data

`film-neighbours.bin` — for each film (by TMDB id), the films most like it, used by "More like
this" (`src/lib/server/recommendations.ts`). Built by `scripts/build-film-neighbours.mjs` from the
MovieLens "ml-latest" dataset (F. Maxwell Harper and Joseph A. Konstan, 2015, *The MovieLens
Datasets: History and Context*, ACM TiiS 5(4); grouplens.org), July 2023 edition.

It is a transformation of that dataset and is passed on under the same terms: it may be used for
non-commercial purposes only, and may be redistributed only under these same conditions. It is not
endorsed by the University of Minnesota or the GroupLens Research Group.

Format: `CFN1`, film count (u32), then for each film sorted by TMDB id its id (u32) and the offset
of its list (u32); each list is a count (u8) then that many (TMDB id u32, score u8 0–255).

`sports-replays.json` — the sports and esports channels' full games for Live TV's replays (about
124,000, made once up to 2026-11-29; newer ones are found by `src/lib/server/sources/newReplays.ts`).
Read by `src/lib/server/sources/publisherReplays.ts` only while replays are being looked at, and let
go 10 minutes after, so it isn't held in the server's memory all day.

`football-archive.json` - the pre-2009 NFL games listed by pro-football-archive.com (the primary YouTube link of each game, built by `node scripts/build-football-archive.mjs`). Read by `publisherReplays.ts` with the official channels' games.

`nfl-video-archive.json` - older NFL games from nfl-video.com's team pages (2017-2026 and the Super Bowls back to 2000; built by `node scripts/build-nfl-video-archive.mjs`). Read by `sources/replays.ts` beside its recent pages.

`archive-sports.json` - full events from Internet Archive's sports video collections and searches outside them, built by `node scripts/build-archive-sports.mjs` (`ARCHIVE_CACHE=<folder>` keeps metadata between runs). It reads Sports Videos (https://archive.org/details/sports), Sports and Sporting Television without its wrestling subcollection (https://archive.org/details/sportstelevision), VHS Sports (https://archive.org/details/vhssports), and targeted searches for full games/matches outside those collections. **7,499 events** (4,064,224 bytes): wrestling shows (AEW, NJPW, Stardom, NOAH, AJPW, Impact, NWA, ROH, MLW and more; 2,877) and boxing (211), soccer (958), American football (1,194), basketball (985), baseball (543), hockey (122), tennis (36), golf (55), rugby (262), cricket (7), Olympics (13) and motorsport (236; 17 HLS Formula 1 races). A tape holding several complete games (a finals series, a VHS of games) gives each game its own card with a stable id hashed from its file name (`archive:<item>:<8 hex>`; 2,147 cards from 235 multi-game uploads), while alternate broadcasts of one game stay one event. Most are one playable MP4 (the original or Archive's smaller H.264 derivative); Formula Replays races are HLS playlists (`.m3u8` of TS pieces), whose length is read from the playlist and kept on the row. Highlights, previews, practice/qualifying sessions, pre/post shows, numbered parts and half-period clips, ceremonies, video-game uploads, talk/news/sermon shows and partial uploads are left out; dates prefer the title's calendar date (month names, ISO dates, and US/day-first numeric dates chosen by the nearest upload reference; file dates are dropped when the title names another year) or first upload date, never timestamps or volume numbers; duplicate titles are merged after normalising punctuation/versus/filler words when the day or duration matches, with deterministic ordering. Read by `sources/replays.ts` with the team archive; playing a card streams the MP4 or the HLS playlist through Catalog's relay (and the relay points each TS piece back to itself).
