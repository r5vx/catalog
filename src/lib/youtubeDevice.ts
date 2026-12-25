/** Catalog's own window on the computer, whose hidden YouTube window can play a video for it. */
export const catalogDesktop = (ua: string) => ua.includes('Electron/') && !ua.includes('CatalogTV/');
/** A phone, a tablet or a browser: a YouTube video opens in YouTube itself there. (A TV has neither.) */
export const opensYouTube = (ua: string) => !ua.includes('Electron/') && !ua.includes('CatalogTV/');
export const videoFromShare = (key?: string) => /^channel:([A-Za-z0-9_-]{11})$/.exec(key ?? '')?.[1];
export const youtubePage = (id: string) => 'https://www.youtube.com/watch?v=' + encodeURIComponent(id);
