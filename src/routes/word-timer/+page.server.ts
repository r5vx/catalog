/**
 * The word timer no longer needs cross-origin isolation: Whisper runs in one single-thread Web
 * Worker (src/lib/captionWorker.ts), which doesn't need SharedArrayBuffer. Cross-origin isolation
 * also stopped ordinary workers on a COEP page in Electron 38 (see /caption-maker).
 */
