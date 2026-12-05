import { DEFAULT_ACCENT, inkFor, isHexColour } from './accent';
import { readCustomTheme, THEME_COLOURS } from './customTheme';

export function rokuLook(settings: { accentColor?: string; theme?: string; customTheme?: string }) {
	const theme = settings.theme === 'custom' || settings.theme === 'light' || settings.theme === 'black' ? settings.theme : 'dark';
	const palette = theme === 'custom' ? readCustomTheme(settings.customTheme) : THEME_COLOURS[theme];
	const accent = settings.accentColor && isHexColour(settings.accentColor) ? settings.accentColor.trim() : DEFAULT_ACCENT;
	return { theme, ...palette, accent, accentInk: inkFor(accent) };
}
