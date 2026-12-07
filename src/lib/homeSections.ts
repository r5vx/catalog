/**
 * Home's sections that can be hidden (right-click a section's heading, or Settings →
 * Personalization → Home), kept in the `hiddenHome` setting by these keys.
 */
export const HOME_SECTIONS = [
	{ key: 'continue', label: 'Continue watching' },
	{ key: 'watchlist', label: 'From your watch list' },
	{ key: 'yours', label: 'New episodes of your shows' },
	{ key: 'streaming', label: 'New movies to stream' },
	{ key: 'shows', label: 'New TV shows' },
	{ key: 'cinemas', label: 'Movies in cinemas' },
	{ key: 'anime', label: 'Anime this week' }
] as const;

export const homeSectionName = (key: string) => HOME_SECTIONS.find((s) => s.key === key)?.label ?? key;
