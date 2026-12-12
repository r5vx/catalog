# Catalog for iPhone

A real iPhone app, so YouTube can open inside Catalog with no ads. A web page in Safari can't
change YouTube; an app that owns its own browser view can, the way the computer's window and the
Fire TV app do.

## What it is

Two pages in one app:

- **Catalog**: the pages from the computer Catalog runs on, exactly as in Safari. The first start
  asks for the computer's address (typed, or scanned from Settings → Phones).
- **YouTube**: YouTube's own mobile website, loaded straight from YouTube. The app puts two scripts
  at the top of every page of it:
  - `android/assets/youtube-tv.js`, the same no-ads script the computer and the Fire TV use
  - `ios/Catalog/youtube-phone.js`, the pink circle beside YouTube's logo that goes back to Catalog

Nothing of YouTube comes through the computer, so the phone is an ordinary YouTube visitor.
(The older way, YouTube's site fetched by the computer in `src/lib/server/youtubePhone.ts`, is what
stopped after a minute.)

## How Catalog's pages know

The app adds `CatalogPhone/1` to its user agent. `src/lib/phoneApp.ts` looks for it:

- a tap on any link to `/youtube` tells the app to open its own YouTube
- `/youtube` itself answers the app with a redirect to YouTube (the app takes any YouTube address)
- Settings → Phones shows "Connect to another computer"

## Files

| File | What |
| --- | --- |
| `Catalog/MainViewController.swift` | The whole app: both pages, where each link goes, the "couldn't reach" screen |
| `Catalog/WebViews.swift` | How the two pages are set up, and which addresses belong to which |
| `Catalog/SetupViewController.swift` | The first-time screen |
| `Catalog/ScannerViewController.swift` | The camera reading the code on Settings → Phones |
| `Catalog/Store.swift` | The saved address |
| `Catalog/Look.swift` | Colors and buttons |
| `Catalog/TwitchViewController.swift` | Twitch's own website inside the app |
| `Info.plist` | What iOS needs to know: name, version, permissions, the opening screen |
| `PrivacyInfo.xcprivacy` | The privacy manifest App Store Connect reads (no tracking, nothing collected) |
| `Assets.xcassets` | The icon and opening screen. Only the settings: `build.sh` makes the pictures from `static/icon-phone.png` and `static/icon.png` |
| `build.sh` | Builds `build-ios/Catalog.ipa`, or the signed TestFlight copy (Mac only) |
| `try-simulator.sh` | Runs it in the Mac's pretend iPhone and takes pictures |
| `stand-in-catalog.py` | The tiny pretend Catalog those tests talk to |
| `signing-files.ps1` | Makes the TestFlight certificate on Windows, and copies each secret for GitHub |
| `TESTFLIGHT.md` | Getting it onto family iPhones with TestFlight, step by step |

## Building

It can't be built on Windows. GitHub's Mac builder does it: `.github/workflows/build-ios.yml` runs
on a push to the `ios-build` branch, or by hand from the Actions page (on `main` too). The run keeps
`Catalog.ipa` and the pictures under Artifacts. With the six TestFlight secrets set, it also signs a
copy and sends it to TestFlight (`TESTFLIGHT.md`).

There's no Xcode project: `build.sh` compiles the Swift files straight into an app folder, like the
Fire TV app is built without Gradle. What Xcode would add by itself (compiled icons, the DT… keys,
the signature) it adds by hand.

For a new version, raise `CFBundleShortVersionString` in `Info.plist`. `CFBundleVersion` is set to the
run's number by the build.

`ios-build` is an orphan branch holding only what the build needs (main isn't touched until a release).
To refresh it from main's checkout, it needs: `.github/workflows/build-ios.yml`, all of `ios/`,
`android/assets/youtube-tv.js`, `android/assets/twitch.js`, `static/icon-phone.png` and
`static/icon.png`. (As of 2026-12-11 it's behind main: no Twitch, no TestFlight.)

## Installing (TestFlight)

With the $99/year Apple Developer account, family iPhones get it from Apple's TestFlight app, as
internal testers (no review, up to 100 people, each build lasts 90 days). Every step is in
`TESTFLIGHT.md`. Nothing on Apple's side has been made yet, and the signed build has never run.

SideStore (the unsigned `.ipa` signed on the phone with a free Apple ID) was dropped on 2026-11-13:
it needed a computer and a cable for every phone, and re-signing every 7 days.

## With no connection

Catalog's own no-connection page (`static/offline.html`) lists and plays what "Keep on this phone"
kept. The app saves a copy of that page each time it reaches Catalog, and when it can't, shows the
copy as if it came from Catalog's address, so the page finds the kept videos. Its YouTube button
opens the app's YouTube (which needs the internet, not the computer).

"Keep on this phone" needs the secure (Tailscale https) address, as in Safari. What the Home Screen
web app kept stays with Safari; the app keeps its own.

## Saving files

"Save to this device" on the Downloads page saves into the app's folder, which the Files app shows
under On My iPhone → Catalog. The app has to stay on screen while it saves.

## The diary

`Store.note` writes a line for each download step into the app's throwaway folder
(`Library/Caches/catalog-app.log`). `try-simulator.sh` prints it.

## Catalog's side

`static/catalog.ipa` and `/iphone-app` were removed with SideStore (2026-11-13), and Settings →
Phones no longer mentions the app. `src/lib/phoneApp.ts` is still there, so the app works with
Catalog as before. How Settings → Phones would point people to TestFlight is planned at the end of
`TESTFLIGHT.md`, not built.

## Not in the app yet

- Downloads carrying on with the app closed.

(Newer versions: TestFlight tells testers itself.)
