# Catalog's meeting point

A small server on Cloudflare's free plan (a Worker and a D1 database) that Catalogs in different
houses talk through. **No video goes through it**, and nothing from a Catalog's Settings does
(never the TMDB key or the Febbox sign-in): only names, titles, progress and small notes.

It lives at `https://catalog-meeting.catalog-meet-f5725.workers.dev` (the address is built into
`src/lib/server/online.ts` and `android/assets/setup.html`).

## Files

| File | What |
| --- | --- |
| `src/worker.js` | The whole server |
| `schema.sql` | Its tables (safe to run again) |
| `wrangler.toml` | Its name and which database it uses |
| `secrets.local.json` | The join code and the owner's key. **Never on GitHub** (ignored) |

## The two keys

- **Join code** (`JOIN_CODE`): what a Catalog types under Settings → Online to join. Give it to
  family and friends. Without it nobody can join.
- **Owner's key** (`ADMIN_KEY`): typed once on the owner's own computer, to read the reports
  Catalogs send (Settings → Online → Problem reports, shown only once the key is kept), and
  `GET /v1/usage`: requests by feature and total requests and database rows read and written per day, the last 30 days, against
  the free plan's limits (Settings → Owner → Server use), plus registered installations and their
  last 24h/7d activity counts. Direct Worker calls use `X-Catalog-Admin`; Catalog's
  `GET /api/online/usage` also requires the active profile's owner session. The
  server counts wrong tries per address: after 10 in a day that address is refused until tomorrow.

Both are in `secrets.local.json`. To change one: edit the file, then run
`npx wrangler secret bulk secrets.local.json` from this folder.

## Putting a change online

From this folder:

```bash
npx wrangler deploy
```

After changing `schema.sql`:

```bash
npx wrangler d1 execute catalog-meeting --remote --file schema.sql --yes
```

## Waiting for the next Catalog release (updated 2026-12-30)

Deploy this `cloud/` folder in the same step as the next GitHub release, not on its own unless the owner asks (see `HANDOFF.md` §7). **Three** Worker changes are waiting in this checkout:

1. **Friend codes ask first — Patch 102.** `POST /v1/friends/add` keeps a request until the other person answers; `GET /v1/friends` also returns `sent`, `/v1/notifications?friends=1` includes `friend` cards, and `/v1/info` says `friendAsks: 1`. No new tables.
2. **One-minute watch-together invites — Patches 112 → 115.** `POST /v1/messages` limits invite whispers (`Watch together with me: room CODE`) to one from the same account to the same friend per **60 seconds**, with **no hourly cap** (Patch 112's five-minute gap plus three an hour was replaced in Patch 115). Ordinary whispers are unaffected. No new tables.
3. **Comment likes notify and notifications delete permanently — 2026-12-30.** `POST /v1/comments/:id/vote` adds a `like` notification when someone else likes a comment (and rings their bell); taking the vote back removes it, and deleting the comment removes its like cards. The vote body may carry `title`, `poster` and `href` for the card. `DELETE /v1/notifications/:id` deletes one of the caller's own notifications for good. No new tables or columns.

None of these needs a D1 schema run or a secret change. Run `npx wrangler deploy` from `cloud/`, then check `GET /v1/info` answers `ok: true` and `friendAsks: 1`. There is no separate `/v1/info` flag for the invite or notification rules: with two test houses, check that an immediate second invite gets **429** and another after 60 seconds succeeds, and that likes and permanent notification deletion work (`friend-requests-test` covers both with the local server).

## News the moment it happens (bells)

Each computer keeps one socket open to its own **bell** (`GET /v1/push` with the house's key; the
`Bell` class in `src/worker.js`, a SQLite-backed Durable Object per house, on the free plan). A
whisper rings the bells of the houses its person is on (`{"t":"msg","to":<account>,"id":<n>}`), and
a room's change (join, leave, play/pause/skip, a group-chat line) rings everyone in the room
(`{"t":"room","code":<code>}`). Nothing private goes down the socket: the Catalog then asks as it
always did. `GET /v1/info` says `"push": 1` when the server has bells; older Catalogs never open a
socket and work as before.

Costs: the bells sleep between rings (no duration billed); Catalog sends `ping` every 50 s only
while one of its screens is open, answered `pong` without waking the bell. Socket opens and rings
count toward Durable Object usage; Cloudflare bills incoming application WebSocket messages at
20:1 and doesn't charge for outgoing messages. The free allowance is 100,000 Durable Object requests a day (not shown in Server use;
see the dashboard's Durable Objects page). The first deploy with bells needs no database change,
only `npx wrangler deploy` (the `[[migrations]]` in `wrangler.toml` makes the class).

### Where the requests go

All endpoint names below are under `/v1/`; each call uses one Worker request. An authenticated
call first looks up the installation, then usually its member, account and avatar. These are
indexed lookups; an installation's last-seen row updates at most hourly. The table describes
additional D1 work. Rows **scanned**, joins and changed indexes count, not just returned JSON
rows, so these are cost shapes rather than fixed billable counts.

| Calls | Trigger | Additional D1/DO work |
| --- | --- | --- |
| `info` | One capability request shared by push, library sync and sharing, per running host per hour on demand | No endpoint D1 or DO work |
| `push` | One socket per running host with a listening screen, reopened on loss | Installation lookup only; one DO upgrade. Browser `/api/online/news` SSE and its 25s keepalive are local, even with several screens |
| `sync` GET/PUT | Per enabled profile, progress and library rounds every 2min in use / 20min idle; also startup, return, playback freshness check, pause/stop, settings, linking and catch-up | One revision scan per page; each PUT updates the account revision and upserts up to 300 client rows plus affected indexes. One batch already covers many local changes; unchanged rounds do not upload |
| `status`, `presence` | Actual use at most every 2min; shared playback at most every minute and cleared on pause/leave, with explicit status changes on demand | One row upsert or delete; invisibility can also delete presence |
| `seen` PUT, `activity` PUT | Local checks at startup, on library changes, then every 10min / 5min; send only if changed | Seen deltas (including indexes; first sync can be large) and one activity row per changed feed |
| `messages`, `messages/threads`, `messages/with/:id`, `messages/read` | Push event fetches new chat; 5min visible safety poll. Without push, 15s chatting, 60s foreground quiet, 3min background visible; no minimized chat polling. Opening threads, sending and marking read are on demand | Reads inbox/friends/rooms; send rate-limit and message insert, mark-read upsert. Sends ring one DO per recipient installation (group rooms fan out to members) |
| `rooms`, `rooms/:code` and `join/state/leave` | Room checks only in a room: 30s with push, otherwise 1.5s with company or 8s alone. Join, leave, playback changes and push trigger extra calls; room replies carry chat too | Room, member and optional chat lookups; membership heartbeat only if stale (20s); state/join/leave write and ring one DO per member installation |
| `friends`, `friends/:id` and `friends/{code,add,request,unrequest,answer}` | Friend actions/page visits; Friends page 30s in focus / 2min visible background / none hidden, and badge refresh on demand at most every 10min per profile | Friend joins (presence, status, accounts, avatars); mutations change code/request/friendship rows |
| `activity` GET, `seen` GET, `people/:id/{profile,library}`, `friends/:id/friends`, `avatar/:id`, `banner/:id`, `profile`, `privacy` | Opening feeds/title/profile/library pages or editing a profile; versioned pictures cached by the Catalog host | Read matching rows/joins or write edited rows; profile images can add writes |
| `lists` GET, `lists/mine`, `lists` PUT, `people/:id/lists`, `people/:id/lists/:list` | Opening the Watch list page, a profile, a friend's list or Send to friends; once per profile with lists at startup, then only a moment after one of them changes | Reads friends' open lists and the ones sent to whoever asks; a PUT writes only the lists whose contents changed and deletes the ones nobody else may see any more |
| `lists/send`, `lists/:id/guests/:friend` DELETE | Pressing Send, or taking a list back from a friend | The list, and for each friend a guest row and a notification; each counts as one of the sender's 40 recommendations a day and rings that friend's bell |
| `houses`, `hello`, `me`, `link/{code,join}`, `signout`, `google/{start,callback,confirm}` | Join, startup/profile refresh, edits/linking/sign-out or sign-in | At least account/member lookups for established profiles; writes for first use or changes; rate-limit/code rows on relevant actions |
| `shared/{skips,subtiming,sharpness}` | Playback lookup or publishing a result when shared lookups enabled | Keyed lookup or upsert |
| `reports`, `reports/:id`, `usage`, `pair`, `pair/:code` | Enabled problem reports, owner opening/refreshing usage or reports, owner report actions, TV pairing and its preflight | Limit-counter and report/pair writes as applicable; owner usage reads up to 30 daily totals and scans installations for aggregate counts |

For scale, an **illustrative** day with one online host/profile, both syncs enabled, open all day,
4h of use including 2h watching, and no rooms: **480 → 360** scheduled sync GETs, up to
**288 → 24** capability checks, **48** safety chat polls with push, up to **120** status and **120**
presence updates, or about **1,056 → 672 Worker requests** before uploads, page visits, changes and
retries. Idle means no local use after the 15min grace period; the other 20h are assumed hidden for
chat. With a small history, a rough steady-state budget is **~700–850 requests**, **~2–5k D1
reads** and **several hundred D1 writes** per host/day; the last two are order-of-magnitude
estimates, not measured production billing. Extra profiles multiply sync traffic; active Friends
pages add up to 120 calls/h and two hours of room use adds 240 safety calls per member with push
or up to 4,800 without push. DOs receive one upgrade per connect and one RPC per destination ring;
if 4h of 50s application pings are billed as incoming frames, budget about 15 request equivalents
at 20:1 (288 raw messages), not 288 Worker requests.

Use the Cloudflare dashboard to confirm quota use. Catalog's counters tally D1 request metadata
and persisted totals, but can miss asynchronous work or in-memory counts on isolate eviction,
and don't include other Workers, DOs or manual D1 use. Cloudflare's published allowances:

| | Free | Workers Paid ($5 monthly minimum) |
| --- | --- | --- |
| [Worker](https://developers.cloudflare.com/workers/platform/pricing/) | 100k requests/day; 10ms CPU/invocation | 10M requests and 30M CPU ms/mo; $0.30/M requests and $0.02/M CPU ms over |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) | 5M rows read and 100k written/day; 5 GB storage | 25B reads, 50M writes and 5 GB included; $0.001/M reads, $1/M writes, $0.75/GB-mo over |
| [SQLite DO](https://developers.cloudflare.com/durable-objects/platform/pricing/) | 100k requests and 13k GB-s/day; 5M reads and 100k writes/day; 5 GB storage | 1M requests, 400k GB-s, 25B reads, 50M writes and 5 GB-mo included; $0.15/M requests, $12.50/M GB-s, $0.001/M reads, $1/M writes, $0.20/GB-mo over |

`scripts/dev/online/pushtest.mjs` tries it through two test Catalogs on a local server (`--slow`
also waits out the two minutes after which a socket nobody listens to is closed).

## Signing in with Google (not set up yet)

The server has it built, switched off until it is given a Google client:

1. In Google Cloud Console, make an OAuth client of type "Web application" with the redirect
   address `https://catalog-meeting.catalog-meet-f5725.workers.dev/v1/google/callback`.
2. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `secrets.local.json` and run the
   `secret bulk` line above.

Settings → Online then shows "Sign in with Google". Google's page opens in the computer's own
browser, and the person confirms which computer asked before anything is joined.

## How it stays safe

- A Catalog's key is random and only its SHA-256 is kept here.
- Joining needs the join code, and one address can only try a few times a day.
- Codes for friends, for joining computers and for TVs work once and run out.
- Everything sent is cut to a size and a shape; a problem report's addresses lose everything
  after `?` before they leave the house (video links carry sign-ins there).
- Each person only ever sees their own synced progress and their own friends.

## Trying it

`scripts/dev/online/cloudtest.mjs <server address> cloud/secrets.local.json` tries every address with two
pretend houses. `housetest.mjs` does the same through two test Catalogs (library copies on ports 5297
and 5301). Both leave test rows behind: empty the tables afterwards.

### Trying a change before it goes online

The server runs on this computer too, with its own empty database, so nothing real is touched:

```bash
npx wrangler d1 execute catalog-meeting --local --persist-to <a temp folder> --file schema.sql
```

```bash
npx wrangler dev --local --port 8799 --ip 127.0.0.1 --persist-to <the same folder> --var JOIN_CODE:TESTJOIN --var ADMIN_KEY:TESTADMIN
```

A test Catalog talks to it when its `settings` table has `onlineUrl` = `http://127.0.0.1:8799`.

Library sync between one person's computers: seed two empty test libraries with
`scripts/dev/online/librarytest-seed.mjs <library.db> a|b`, run them on 5297 and 5301, then
`librarytest.mjs <A's library.db> <B's library.db>` (31 checks). `cloudtest.mjs` runs against the local
server too, with a secrets file holding `{"JOIN_CODE":"TESTJOIN","ADMIN_KEY":"TESTADMIN"}`.

When `wrangler dev` is stopped from a background shell, its `workerd.exe` processes can stay behind on
port 8799 (three were found from earlier sessions on 2026-11-14): end them before starting it again.
`scripts/dev/online/seentest-seed.mjs <library.db> a|b` sets that (and a few watched titles) in two
empty test libraries, and `seentest.mjs` then tries friends-who-watched and pictures through them
(20 checks; it waits 100 s for the watched titles to be sent).
