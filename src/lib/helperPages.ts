/**
 * Pages nobody looks at: the computer opens them in windows of its own to listen, compare and take
 * preview pictures (electron/main.cjs). They're drawn without menus, backgrounds or messages.
 */
export const isHelperPage = (path: string): boolean => /^\/(strip-maker|skip-maker|speech-maker|caption-timer|caption-maker|word-timer)(\/|$)/.test(path);
