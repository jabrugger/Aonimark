import assert from 'node:assert/strict';

import { describe, onTestFinished, test } from 'vitest';

import { handleModalBackdropContextMenu } from '../src/lib/utils/modalContextMenu.js';
import { type KeyContext, type KeyStroke, type ViewerCommand, viewerCommandFor } from '../src/lib/utils/viewerKeymap.js';
import { PLATFORMS } from './keymapHarness.js';
import { ChoiceDialog } from '../src/lib/utils/choiceDialog.svelte.js';

describe('viewer keymap', () => {
	/*
	 * The document-level dispatcher, called rather than read.
	 *
	 * `shortcuts.test.ts` and `shortcuts.editor.test.ts` already sweep
	 * the whole keymap chord by chord and hold it against the shortcuts panel; what
	 * is here is the handful of claims that a sweep cannot make — the ones about
	 * the CONTEXT rather than the chord, which the sweep fires with one fixed
	 * context, and the two that need a real DOM.
	 *
	 * A `.spec.ts` for the DOM: `canUsePreviewWidthShortcut` matches a selector
	 * against a real element, and a hand-made object with a `closest` method would
	 * be asserting against the test's own idea of the selector rather than the
	 * browser's. See AGENTS.md on which runner a test belongs to.
	 */

	const READING: KeyContext = {
		mode: 'app',
		osType: 'windows',
		
		overlayOpen: false,
		dialogOpen: false,
		
		
	};

	const chord = (key: string, code: string, mods: Partial<KeyStroke> = {}): KeyStroke => ({
		key,
		code,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		...mods,
	});

	test('nothing is dispatched before the app has loaded', () => {
		// `mode !== 'app'` was the handler's first line and the only branch condition
		// that could not be reached by firing a chord at it, because the harness
		// pinned `mode: 'app'` to get any answer at all.
		const modS = chord('s', 'KeyS', { ctrlKey: true });
		assert.equal(viewerCommandFor(modS, READING), 'save');
		assert.equal(viewerCommandFor(modS, { ...READING, mode: 'loading' }), null);

		// And it is the whole keymap, not just Save: a splash screen answers nothing.
		for (const platform of PLATFORMS) {
			for (const key of ['w', 'q', 'e', 'o', 't', 'n', ',', '0']) {
				assert.equal(
					viewerCommandFor(chord(key, `Key${key.toUpperCase()}`, { ctrlKey: true }), {
						...READING,
						osType: platform.osType as KeyContext['osType'],
						mode: 'loading',
					}),
					null,
					`${platform.name}: Mod+${key} while loading`,
				);
			}
		}
	});

	test('Ctrl+Q quits on every platform, and the Windows key is not Ctrl', () => {
		const modQ = chord('q', 'KeyQ', { ctrlKey: true });
		assert.equal(viewerCommandFor(modQ, { ...READING, osType: 'windows' }), 'app-exit');
		assert.equal(viewerCommandFor(modQ, { ...READING, osType: 'linux' }), 'app-exit');
		// `osType` is `'unknown'` until the Rust command answers. Quit is not the
		// destructive branch that has to fail closed — Ctrl+F4 is, and it does — but
		// an unknown platform must still behave like the majority of them rather
		// than like a fourth case nobody wrote.
		assert.equal(viewerCommandFor(modQ, { ...READING, osType: 'unknown' }), 'app-exit');

		// Win+Q, Win+S and the rest belong to the shell: the dispatcher reads
		// `ctrlKey` only, so the Windows key reaches nothing.
		const winQ = chord('q', 'KeyQ', { metaKey: true });
		assert.equal(viewerCommandFor(winQ, READING), null);
	});

	test('the zoom-in chord answers both spellings of “Mod plus”', () => {
		// `+` IS the shifted `=` on the layouts that have both, so this branch cannot
		// demand Shift be up. The keymap sweep only ever fires unshifted characters,
		// so it sees the `=` half and never the `+` half; this is the other half.
		assert.equal(viewerCommandFor(chord('=', 'Equal', { ctrlKey: true }), READING), 'zoom-in');
		assert.equal(viewerCommandFor(chord('+', 'Equal', { ctrlKey: true, shiftKey: true }), READING), 'zoom-in');
		// And the shifted `=` spelling that is NOT `+` stays unbound: on a layout
		// where Shift+= is something else, the app has not claimed it.
		assert.equal(viewerCommandFor(chord('=', 'Equal', { ctrlKey: true, shiftKey: true }), READING), null);
		// Alt is up in every spelling — Mod+Alt+= is not zoom.
		assert.equal(viewerCommandFor(chord('+', 'Equal', { ctrlKey: true, shiftKey: true, altKey: true }), READING), null);
	});

	test('Mod+L is not bound', () => {
		// Auto-reload is a toggle a user flips rarely, from the menu or the title
		// bar; it gave up its chord so Ctrl+L stays free.
		assert.equal(viewerCommandFor(chord('l', 'KeyL', { ctrlKey: true }), READING), null);
	});

	test('Mod+Alt+Z reaches Zen mode from the preview', () => {
		// #800. Zen was only an `editorAction`, so the chord did nothing without
		// Monaco on screen.
		const zen = chord('z', 'KeyZ', { ctrlKey: true, altKey: true });
		assert.equal(viewerCommandFor(zen, READING), 'toggle-zen-mode');
		assert.equal(viewerCommandFor(zen, { ...READING}), 'toggle-zen-mode');

		// Mod+Z is undo and Mod+Shift+Z redo; neither may land here.
		assert.equal(viewerCommandFor(chord('z', 'KeyZ', { ctrlKey: true }), READING), null);
		assert.equal(viewerCommandFor(chord('z', 'KeyZ', { ctrlKey: true, shiftKey: true }), READING), null);
		assert.equal(viewerCommandFor(chord('z', 'KeyZ', { ctrlKey: true, altKey: true, shiftKey: true }), READING), null);
	});

	test('AltGr typing a character is not a Mod+Alt chord', () => {
		// Windows sends AltGr as Ctrl+Alt, with the AltGraph modifier on. Polish
		// types ż with AltGr+Z, which was toggling Zen mode instead.
		const altGr = (key: string, code: string): KeyStroke => ({
			...chord(key, code, { ctrlKey: true, altKey: true }),
			getModifierState: (name: string) => name === 'AltGraph',
		});
		assert.equal(viewerCommandFor(altGr('ż', 'KeyZ'), READING), null);
		assert.equal(viewerCommandFor(altGr('[', 'BracketLeft'), { ...READING}), null);

		// A real Ctrl+Alt still is.
		const zen = { ...chord('z', 'KeyZ', { ctrlKey: true, altKey: true }), getModifierState: () => false };
		assert.equal(viewerCommandFor(zen, READING), 'toggle-zen-mode');
	});

});

describe('modal backdrop', () => {
	test('modal backdrop consumes context-menu events outside text fields', () => {
		const backdrop = document.createElement('div');
		backdrop.innerHTML = '<div class="modal-content"><p>Rename</p><input /><textarea></textarea></div>';
		document.body.append(backdrop);
		onTestFinished(() => backdrop.remove());
		backdrop.addEventListener('contextmenu', handleModalBackdropContextMenu);
		let reachedDocument = 0;
		const count = () => reachedDocument++;
		document.addEventListener('contextmenu', count);
		onTestFinished(() => document.removeEventListener('contextmenu', count));

		const rightClick = (target: Element) => {
			const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
			target.dispatchEvent(event);
			return event.defaultPrevented;
		};

		// No native menu over the dialog, and the app's own menus never hear it.
		assert.equal(rightClick(backdrop.querySelector('p')!), true);
		assert.equal(rightClick(backdrop), true);
		assert.equal(reachedDocument, 0);

		// The prompt input keeps the webview's Cut/Copy/Paste.
		assert.equal(rightClick(backdrop.querySelector('input')!), false);
		assert.equal(rightClick(backdrop.querySelector('textarea')!), false);
		assert.equal(reachedDocument, 2);
	});
});

describe('choice dialog', () => {
	test('a second dialog settles the first instead of orphaning it', async () => {
		// One dialog, one resolver. A second question used to overwrite the first
		// caller's resolver, so that caller awaited forever — when it was the close
		// walk, the window could not be closed again.
		const dialog = new ChoiceDialog();
		const first = dialog.ask('first', { title: 'Unsaved', kind: 'warning' });
		const second = dialog.ask('second', { title: 'Unsaved', kind: 'warning' });
		assert.equal(dialog.message, 'second');
		dialog.close('discard');

		assert.equal(await Promise.race([first, Promise.resolve('never settled')]), 'cancel');
		assert.equal(await second, 'discard');
		assert.equal(dialog.show, false);
	});
});

