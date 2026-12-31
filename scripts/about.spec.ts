import assert from 'node:assert/strict';

import { flushSync, mount, unmount } from 'svelte';
import { onTestFinished, test, vi } from 'vitest';

const opened: string[] = [];
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: async (url: string) => {
		opened.push(url);
	},
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '9.8.7' }));

// The dialog imports the settings store, so the Tauri bridge is stubbed first.
(window as any).__TAURI_INTERNALS__ = {
	metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
	invoke: (cmd: string) => Promise.resolve(cmd === 'get_os_type' ? 'windows' : null),
	transformCallback: (fn: unknown) => fn,
};

const { default: AboutDialog } = await import('../src/lib/components/AboutDialog.svelte');

test('the About dialog shows the version, author and license, and opens its two links', async () => {
	const dialog = mount(AboutDialog, { target: document.body, props: { show: true, onclose: () => {} } });
	onTestFinished(() => void unmount(dialog));
	flushSync();
	await vi.waitFor(() => assert.match(document.body.textContent ?? '', /v9\.8\.7/));

	const text = document.body.textContent ?? '';
	for (const part of ['Aonimark', 'Jorge Andrés Brugger · ideaworks', 'BSD 3-Clause License', 'Alec Ames']) {
		assert.ok(text.includes(part), `missing: ${part}`);
	}

	for (const link of document.querySelectorAll<HTMLButtonElement>('.link')) link.click();
	assert.deepEqual(opened, ['https://ideaworks.com.ar/software/aonimark/', 'https://github.com/jabrugger/Aonimark']);
});
