/**
 * The caption maker no longer needs cross-origin isolation: each caption worker runs Whisper on
 * one WASM thread, and several workers do the stretches side by side. (Cross-origin isolation
 * also stopped Electron from starting ordinary workers on this page.)
 */
