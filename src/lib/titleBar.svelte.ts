/**
 * The desktop app's title bar in the theme's colors (Settings → Personalization → Layout, Windows
 * only): the window has no frame of its own, Windows draws just the minimize, maximize and close
 * buttons in the colors given here, and the layout draws a strip to drag it by (electron/main.cjs,
 * electron/preload.cjs `catalogWindow`). In a browser there's no such window, so
 * `titleBarBridge()` is undefined there.
 */
export type BarRequest = { on: boolean; color?: string; symbol?: string };
export type BarAnswer = { drawn: boolean; restart: boolean };

type Bridge = {
	titleBar(request: BarRequest): Promise<BarAnswer>;
	titleBarInfo(): Promise<{ drawn: boolean; height: number }>;
	relaunch(): void;
};

export const titleBarBridge = (): Bridge | undefined =>
	typeof window === 'undefined' ? undefined : (window as Window & { catalogWindow?: Bridge }).catalogWindow;

/** What the window last said: the choice shows after a restart (the frame is fixed when the window opens). */
export const titleBarState = $state({ restart: false });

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
