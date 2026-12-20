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
	// On by default for desktop profiles that haven't chosen; an explicit Off (saved.enabled === false)
	// stays off. Discord's own Activity Sharing/privacy settings still control what it displays.
	return { enabled: saved?.enabled !== false, hideTitle: saved?.hideTitle === true, hideGames: saved?.hideGames === true };
}

export function saveDiscordPreference(profile: number, preference: Preference) {
	updateSettings({ discordPresenceByProfile: JSON.stringify({ ...preferences(), [profile]: preference }) });
}
