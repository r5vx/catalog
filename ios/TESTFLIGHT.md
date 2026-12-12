# Catalog for iPhone through TestFlight

How to get the iPhone app onto family iPhones with Apple's TestFlight, once you have the paid Apple
Developer account. The code side is ready: after the setup below, each new build is one button on
GitHub, and phones get it from the TestFlight app.

**What doesn't change:** each phone still needs Tailscale on, and the computer with Catalog (yours, or
mom's laptop) still has to be on. TestFlight only changes how the app gets onto the phone.

**What it costs:** $99 a year. If the membership ends, the app stops opening on every phone.

**Time:** about an hour the first time, spread over a day or two (Apple can take up to 48 hours to
approve the membership).

---

## 1. Join the Apple Developer Program

1. On the computer, go to **developer.apple.com/programs/enroll** and sign in with your Apple ID.
   Apple needs two-factor authentication turned on for it (most Apple IDs have it).
2. Enroll as an **Individual**. Pay the $99.
3. Wait for Apple's email saying the membership is active.

Your legal name becomes the "seller" name. It only shows publicly if an app ever goes on the App Store,
which this one won't.

## 2. Make the app's ID (the bundle id)

1. Go to **developer.apple.com/account** → **Certificates, IDs & Profiles** → **Identifiers** → the **+**.
2. Pick **App IDs** → Continue → **App** → Continue.
3. Description: `Catalog`. Bundle ID: **Explicit**, something like `com.yourname.catalog`
   (lowercase letters, numbers and dots; nobody else in the world can have used it; it can't be changed
   later). Write it down.
4. Leave every capability unticked. Continue → Register.

Nothing in the code needs this bundle id typed in: the build reads it from the profile you make in step 4.

## 3. Make the certificate (on this PC)

Apple's usual way needs a Mac, so a small script does it here instead. Everything it makes goes in
`Documents\Catalog iPhone signing`, outside the catalog folder, so none of it can reach GitHub. **Keep
that folder private** (anyone with those files could sign apps as you).

1. In PowerShell, in the catalog folder:
   ```powershell
   powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 request
   ```
   It opens the folder, which now has `catalog.csr` (for Apple) and `catalog.key` (never upload this).
   It needs OpenSSL, which comes with Git for Windows.
2. On **developer.apple.com/account** → **Certificates** → the **+** → **Apple Distribution** → Continue.
3. Choose `catalog.csr` from that folder → Continue → **Download**. You get `distribution.cer`.
4. Back in PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 finish
   ```
   It finds the `.cer` in Downloads and makes `Catalog.p12` with a new password beside it.

The certificate lasts a year (see "Every year" below).

## 4. Make the provisioning profile

1. **developer.apple.com/account** → **Profiles** → the **+**.
2. Under **Distribution**, pick **App Store Connect** → Continue. (Not Ad Hoc, not Development.)
3. App ID: the `Catalog` one from step 2 → Continue.
4. Certificate: the one from step 3 → Continue.
5. Name: `Catalog App Store` → Generate → **Download**. It lands in Downloads as a `.mobileprovision`.

## 5. App Store Connect: the app's record and a key for GitHub

**The app's record**

1. Go to **appstoreconnect.apple.com** → **Apps** → the **+** → **New App**.
2. Platforms: **iOS**. Name: it has to be unique on the whole App Store, so plain "Catalog" is probably
   taken. Anything works, like "Catalog Family Library". The phone still shows "Catalog" under the icon.
3. Primary language: English (U.S.). Bundle ID: the one from step 2. SKU: anything, like `catalog-1`.
   User access: Full Access. **Create**.

Nothing else on the app's page needs filling in for TestFlight with your own family.

**The key GitHub uploads with**

1. In App Store Connect: **Users and Access** → **Integrations** → **App Store Connect API** → **Team Keys**.
   The first time, Apple asks you to request access. Accept, and the page opens.
2. The **+** (Generate API Key). Name: `GitHub builds`. Access: **App Manager**. Generate.
3. **Download API Key**. Apple lets you download it **only once**: it's `AuthKey_XXXXXXXXXX.p8` in
   Downloads. Move it into `Documents\Catalog iPhone signing` next to the rest.
4. On the same page, above the list, there's an **Issuer ID** (a long id with dashes). You'll copy it in
   step 6.

## 6. Put the six secrets on GitHub

On github.com, open Catalog's repository → **Settings** → **Secrets and variables** → **Actions** →
**New repository secret**. Make one for each line below. The name must be exactly as written. For most
of them the script puts the value on the clipboard: run its line, then paste into "Secret".

| Name | What to paste |
| --- | --- |
| `IOS_DIST_CERT_P12` | `powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 copy cert` |
| `IOS_DIST_CERT_PASSWORD` | `powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 copy password` |
| `IOS_PROFILE` | `powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 copy profile` |
| `ASC_KEY_P8` | `powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 copy key` |
| `ASC_KEY_ID` | `powershell -ExecutionPolicy Bypass -File ios\signing-files.ps1 copy keyid` |
| `ASC_ISSUER_ID` | The Issuer ID from step 5, copied from App Store Connect's page |

GitHub never shows a secret again after it's saved, and never prints it in a run's log. Until all six
are there, the build makes only the unsigned app, as it always has.

## 7. Build and send it

1. On github.com, Catalog's repository → **Actions** → **Build iPhone app** → **Run workflow**.
2. Branch: **main**, once a Catalog release has included the TestFlight changes (they're in the checkout
   now, not on GitHub yet). Before that, ask Claude to put the iPhone app on the `ios-build` branch, and
   the run starts by itself.
3. It takes about 20–25 minutes (most of it is testing the app in a pretend iPhone). A green tick means
   it's sent; the run's summary says "Build N sent".
4. In App Store Connect → **Apps** → your app → **TestFlight**, the build shows as Processing, then
   ready, usually within 30 minutes. Apple emails you when it's done.

Each run makes a new build number by itself. To change the version people see (1.0), raise
`CFBundleShortVersionString` in `ios/Info.plist`.

## 8. Add the family as testers

Testers are people on your App Store Connect team. Up to 100 of them, and each can use the app on up to
30 devices.

1. **Users and Access** → **People** → the **+**.
2. Their name and email (the email of the Apple ID on their iPhone is simplest). Role: **Marketing**.
   It's the role with the least power that Apple lets test. They can't upload builds, add people or
   touch your account. Under Apps, pick only Catalog. They never need to open App Store Connect.
   **Invite**.
3. They get an email from Apple inviting them to your team, and accept it.
4. Back in your app → **TestFlight** → **Internal Testing** → the **+** next to it → a group named
   `Family`. Turn on **Automatic distribution** (new builds go to them by themselves). Add the testers.

You can add yourself the same way: as the account holder you're already on the team.

## 9. What testers do on their iPhone

1. Install **TestFlight** from the App Store (Apple's free app).
2. Open Apple's TestFlight email **on the iPhone** → **View in TestFlight** → **Accept** → **Install**.
3. Catalog appears on the Home Screen (a small orange dot by its name means it's a test build).
4. First start: with Tailscale on, type the computer's address or scan the code on the computer's
   Settings → Phones.

New builds: TestFlight sends a notice and they tap **Update** (or turn on automatic updates in
TestFlight). **Each build stops opening 90 days after it was sent**, so run the workflow (step 7) at
least every two months, even with nothing changed: every run is a fresh build.

## Every year

- Apple asks for the $99 again.
- The certificate (step 3) and the profile (step 4) expire after a year. Make new ones: run
  `ios\signing-files.ps1 request` again (it keeps the same key), steps 3 and 4 again, then replace
  `IOS_DIST_CERT_P12`, `IOS_DIST_CERT_PASSWORD` and `IOS_PROFILE` on GitHub. The API key doesn't expire.

## Apple's review, honestly

- **Internal testers** (step 8: people on your App Store Connect team) **skip Apple's review.** That's
  the whole plan here. Apple's developer agreement still covers the app; internal testing just has no
  review step.
- **External testers** (anyone not on your team, by email or a public link) go through **Beta App
  Review** for the first build of each version, against the App Store's rules. This app would very
  likely be turned down there: it blocks YouTube's ads, plays a personal streaming library, and allows
  plain http to any address (App Review asks for a reason). Describing it as something else to get
  through isn't on the table, so it stays with internal testers, and it doesn't go on the App Store.

## If a run fails

The red step's log says why. The usual ones:

| The log says | Fix |
| --- | --- |
| "Missing secrets: …" (a warning, run still green) | Step 6: that secret's name is misspelled or missing |
| "The certificate didn't open" | Step 6: `IOS_DIST_CERT_P12` and `IOS_DIST_CERT_PASSWORD` don't belong together. Copy both again |
| "No Apple Distribution certificate" | Step 3: the certificate type must be Apple Distribution |
| "This profile lists phones" | Step 4: the profile must be App Store Connect, not Ad Hoc or Development |
| An error about authentication or the API key | Step 5/6: `ASC_KEY_ID`, `ASC_ISSUER_ID` or `ASC_KEY_P8` |
| No app found for the bundle id | Step 5: the app record's bundle id must be step 2's |
| "SDK version issue" (90725) or "too old" | Apple wants a newer Xcode: change `runs-on:` in `.github/workflows/build-ios.yml` to the newest macOS image |

Or paste the log to Claude.

**Not proven yet:** the signed build and the upload have never run, because there's no developer account
to run them with. Expect the first real run to need a fix or two. The unsigned build works as before.

---

## For Claude: how it's built

- `.github/workflows/build-ios.yml` builds the unsigned `Catalog.ipa` and the pretend-iPhone pictures
  as before. When all six secrets exist (`TESTFLIGHT` env, true/false only) it then selects the newest
  non-beta Xcode ≥ 26 (App Store Connect requires the iOS 26 SDK since 2026-04-28), imports the .p12
  into a throwaway keychain, runs `bash ios/build.sh store`, and `xcrun altool --validate-app` then
  `--upload-app` with the API key (`API_PRIVATE_KEYS_DIR`). altool's text is checked as well as its
  exit code (Xcode 26's altool was seen exiting 0 after errors). `--upload-app` is deprecated in favor of
  `--upload-package` (needs the app's numeric Apple ID too); switch if Apple removes it.
- `ios/build.sh store`: compiles as before, `actool` compiles `ios/Assets.xcassets` (icon from
  `static/icon-phone.png` at 1024, no alpha; launch circle from `static/icon.png`; launch color =
  `Look.surface`) and merges its partial Info.plist (CFBundleIconName). Adds the DT… keys Xcode writes
  (App Store Connect checks the SDK from them), `PrivacyInfo.xcprivacy`, CFBundleVersion =
  `BUILD_NUMBER`. Reads the profile (`security cms -D`), takes the bundle id from its
  application-identifier, refuses Development/Ad Hoc and wildcard profiles, embeds it as
  `embedded.mobileprovision`, writes entitlements from the profile's values (application-identifier,
  team id, get-task-allow false, keychain-access-groups, beta-reports-active) and signs with
  `codesign --generate-entitlement-der`. No SwiftSupport folder: the minimum is iOS 15, where Swift is
  part of the OS.
- If `actool` fails, the unsigned and simulator builds fall back to the old plain icon files; `store`
  stops.
- `ios/signing-files.ps1`: OpenSSL (from Git for Windows) makes the key and CSR, then the .p12 with
  SHA1/3DES packing (OpenSSL 3's default AES packing doesn't open in macOS's `security import`). Tested
  here with a self-signed stand-in certificate; never with a real Apple one.

## Planned in Catalog (not built)

Settings → Phones lost its iPhone app section when SideStore was dropped (2026-11-13). With TestFlight:

- **An owner switch, off by default:** Settings → Phones → "Offer the iPhone app". Catalog's friends
  can't get a TestFlight invite from Catalog itself, so they shouldn't see it unless the owner says so.
- **On an iPhone in Safari, with the switch on:** a short section, "iPhone app", saying it comes
  through TestFlight by invite, with a link to TestFlight on the App Store. No install button and no
  `.ipa` (`/iphone-app` and `static/catalog.ipa` stay removed).
- **The code the app scans:** shown whenever Tailscale is there, with the plain Tailscale address
  (`http://100.x.x.x:4173`) when HTTPS isn't on. The app works over plain http; only "Keep on this
  phone" needs the secure address, which wins when it's on. (`Store.tidy` already reads both.)
- **Inside the app** (`inPhoneApp()` in `src/lib/phoneApp.ts`, still in place): the section is hidden;
  "Connect to another computer" stays as it is.
- **/youtube on an iPhone** ("Not on the iPhone yet"): with the switch on, "Opens in the Catalog app
  for iPhone" instead.
- No update notice in Catalog: TestFlight tells testers about new builds itself.
- Server side: one setting and its save in `src/routes/settings/devices`, the text in `Phones.svelte`
  and `src/routes/youtube/+page.svelte`. A `RELEASE_NOTES.md` line when it's built.
