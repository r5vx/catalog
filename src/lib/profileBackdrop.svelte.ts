import type { Fit } from './pictureFit';

/**
 * The picture behind a profile page (Edit profile → Background; NameStyle.pageBg), while that
 * profile is open. The root layout draws it in place of your own background, with the same
 * darkening, blur and fit, so a friend's page looks the way they made it. Null: your own background.
 */
export type ProfileBackdrop = { image: string; dim: number; blur: number; fit: Fit | null };

export const profileBackdrop = $state<{ current: ProfileBackdrop | null }>({ current: null });
