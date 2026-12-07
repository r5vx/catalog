import { currentProfile, onThisComputer } from './profile';
import { readSettings, updateSettings } from './settings';
import { catalogDesktop } from '../youtubeDevice';

type Preference = { enabled: boolean; hideTitle: boolean; hideGames?: boolean };

export function discordAvailable(request: Request, getClientAddress: () => string): boolean {
	if (process.env.CATALOG_DISCORD_PRESENCE !== '1' || !catalogDesktop(request.headers.get('user-agent') ?? '')) return false;
	try {
		return onThisComputer(request.headers, getClientAddress());
	} catch {
		return false;
	}
}

function preferences(): Record<string, Preference> {
	try {
		return JSON.parse(readSettings().discordPresenceByProfile ?? '{}') ?? {};
	} catch {
		return {};
	}
}

export function discordPreference(profile = currentProfile()): Preference {
	const saved = preferences()[profile];
	return { enabled: saved?.enabled === true, hideTitle: saved?.hideTitle === true, hideGames: saved?.hideGames === true };
}

export function saveDiscordPreference(profile: number, preference: Preference) {
	updateSettings({ discordPresenceByProfile: JSON.stringify({ ...preferences(), [profile]: preference }) });
}
