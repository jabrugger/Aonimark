import { openUrl } from '@tauri-apps/plugin-opener';

export const WEBSITE_URL = 'https://ideaworks.com.ar/software/aonimark/';
export const REPOSITORY_URL = 'https://github.com/jabrugger/Aonimark';

/** Open a web page in the user's browser. */
export function openExternal(url: string): void {
	openUrl(url).catch(() => window.open(url, '_blank'));
}
