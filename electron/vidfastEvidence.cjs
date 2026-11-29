/** An embed page, a playlist-shaped error or a manifest alone is not proof of video.
 *  The playlist and its pieces can sit on different hosts (goldenkite.top playlist, stormhive.top pieces). */
const PIECE = /\.(ts|m4s|mp4)$/i;
module.exports = function vidfastEvidence(pageUrl) {
	const expected = new URL(pageUrl);
	const manifests = new Map();
	return (currentPage, frameId, { url, status, mimeType = '' }) => {
		if (!frameId || (status !== 200 && status !== 206)) return null;
		try {
			const page = new URL(currentPage), media = new URL(url);
			if (page.origin !== expected.origin || page.pathname !== expected.pathname || media.protocol !== 'https:' || media.hostname === expected.hostname) return null;
			if (/mpegurl/i.test(mimeType)) {
				if (!manifests.has(frameId)) manifests.set(frameId, url);
				return null;
			}
			const video = mimeType.startsWith('video/') || (PIECE.test(media.pathname) && !/html|json|text/i.test(mimeType));
			return video ? manifests.get(frameId) ?? null : null;
		} catch { return null; }
	};
};
