/**
 * The desktop app's title bar in the theme's colors (Settings → Personalization → Layout, Windows
 * only): the window has no frame of its own, Windows draws just the minimize, maximize and close
 * buttons in the colors given here, and the layout draws a strip to drag it by (electron/main.cjs,
 * electron/preload.cjs `catalogWindow`). In a browser there's no such window, so
 * `titleBarBridge()` is undefined there.
 *
 * On by default (`settings.titleBar !== '0'`). With `settings.titleBarColor` set to a #rrggbb
 * colour the strip and the buttons use that instead of the theme's `--paper` / `--ink`, and the
 * text on it picks black or white by the colour's brightness.
 */
export type BarRequest = { on: boolean; color?: string; symbol?: string };
export type BarAnswer = { drawn: boolean; restart: boolean };

type Bridge = {
	titleBar(request: BarRequest): Promise<BarAnswer>;
	titleBarInfo(): Promise<{ drawn: boolean; height: number }>;
	relaunch(): void;
	/** The program's own texts, asked for and handed back in the page's language (i18n/outsidePages.ts). */
	lines(): Promise<string[]>;
	words(words: Record<string, string>): void;
};

export const titleBarBridge = (): Bridge | undefined =>
	typeof window === 'undefined' ? undefined : (window as Window & { catalogWindow?: Bridge }).catalogWindow;

/** What the window last said: the choice shows after a restart (the frame is fixed when the window opens). */
export const titleBarState = $state({ restart: false });

/** A #rrggbb colour (the form the window's title bar IPC and `settings.titleBarColor` use). */
export const isBarColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/** The text and caption-button colour for a custom title bar colour: dark ink on light, white on dark. */
export function titleBarInk(color: string): string {
	if (!isBarColor(color)) return '#ffffff';
	const channels = [1, 3, 5].map((at) => {
		const v = parseInt(color.slice(at, at + 2), 16) / 255;
		return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	});
	const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
	return luminance > 0.2 ? '#14201d' : '#ffffff';
}

/** A color the page uses, by its custom property ("--paper"), as #rrggbb. */
export function colorOf(property: string): string {
	const probe = document.createElement('span');
	probe.style.color = `var(${property})`;
	document.body.append(probe);
	const css = getComputedStyle(probe).color;
	probe.remove();
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 1;
	const paint = canvas.getContext('2d', { willReadFrequently: true })!;
	paint.fillStyle = '#000000';
	paint.fillStyle = css;
	paint.fillRect(0, 0, 1, 1);
	const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
	return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}
