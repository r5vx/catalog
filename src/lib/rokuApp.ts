/**
 * The Roku app's version, as one number (major, minor, build from roku/manifest: 1.1.0 is 10100).
 * The Roku asks /api/roku/hello for it and says so when the computer's is newer: a Roku gets a new
 * app when it's installed again from the computer (Settings → TV and phones → Install on Roku), or by
 * itself when its developer password is remembered there (rokuInstall.ts updateRokuIfOld).
 * `npm run roku` refuses to pack when this and the manifest disagree, so bump both together.
 */
export const ROKU_APP_VERSION = 10105;
