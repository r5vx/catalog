/** A manga chapter as one long picture: its pages under each other. */

const load = (address: string) =>
	new Promise<HTMLImageElement | null>((done) => {
		const page = new Image();
		page.onload = () => done(page.naturalWidth && page.naturalHeight ? page : null);
		page.onerror = () => done(null);
		page.src = address;
	});

/**
 * The pages as JPEGs, in as few as a browser can draw, cut between two pages (all of a long webtoon chapter in one
 * was shrunk until its words couldn't be read). `missing`: pages that couldn't be loaded, asked for twice.
 */
export async function longPictures(addresses: string[]): Promise<{ pictures: Blob[]; missing: number }> {
	const loaded: (HTMLImageElement | null)[] = [];
	let next = 0;
	const loadSome = async () => {
		while (next < addresses.length) {
			const at = next++;
			loaded[at] = (await load(addresses[at])) ?? (await load(addresses[at]));
		}
	};
	await Promise.all([loadSome(), loadSome(), loadSome(), loadSome()]);
	const pages = loaded.filter((page) => page !== null);
	const missing = addresses.length - pages.length;
	if (!pages.length) return { pictures: [], missing };

	const width = Math.min(1200, Math.max(...pages.map((page) => page.naturalWidth)));
	// (Browsers draw 65,535 down at most; an iPhone 16 million points in all.)
	const tallest = Math.min(60_000, Math.floor((matchMedia('(pointer: coarse)').matches ? 16_000_000 : 64_000_000) / width));
	const heights = pages.map((page) => Math.min(tallest, Math.round((page.naturalHeight * width) / page.naturalWidth)));

	const pictures: Blob[] = [];
	for (let from = 0, to = 0; from < pages.length; from = to) {
		let tall = 0;
		while (to < pages.length && (to === from || tall + heights[to] <= tallest)) tall += heights[to++];
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = tall;
		const brush = canvas.getContext('2d');
		if (!brush) return { pictures: [], missing };
		brush.fillStyle = '#fff';
		brush.fillRect(0, 0, width, tall);
		let y = 0;
		for (let at = from; at < to; at++) {
			// (Narrower only when a single page is taller than a picture can be.)
			const wide = Math.min(width, Math.round((heights[at] * pages[at].naturalWidth) / pages[at].naturalHeight));
			brush.drawImage(pages[at], (width - wide) / 2, y, wide, heights[at]);
			y += heights[at];
		}
		const picture = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
		canvas.width = canvas.height = 0;
		if (!picture) return { pictures: [], missing };
		pictures.push(picture);
	}
	return { pictures, missing };
}
