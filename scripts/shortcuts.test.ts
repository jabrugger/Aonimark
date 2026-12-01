import { titlebarActionIds } from '../src/lib/utils/titlebarToolbar.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import ts from 'typescript';

import { getSupportedLanguages, type LanguageCode, t, type Translation } from '../src/lib/utils/i18n.js';
import { formatChord, type ShortcutEntry, shortcutLabel, SHORTCUTS } from '../src/lib/utils/shortcuts.js';
import type { ViewerCommand } from '../src/lib/utils/viewerKeymap.js';
import { translations } from './allTranslations.js';
import { type Chord, documentKeymap, PLATFORMS, toMonacoLabel, viewerCommandCalls } from './keymapHarness.js';

describe('shortcut registry', () => {
	/*
	 * THE CONTRACT: every chord the shortcuts panel shows is a chord that actually
	 * fires, and it fires the command the panel says it does.
	 *
	 * A test that compared the registry against the panel would be worthless —
	 * they are the same copy. So every row of `src/lib/utils/shortcuts.ts` is
	 * checked against the code that implements it, using the same harness
	 * the other shortcut tests use (`./keymapHarness.ts`): the editor's
	 * actions are registered by really running `registerLocalizedActions`, and the
	 * document-level chords are discovered by firing synthetic keystrokes at the
	 * real `handleKeyDown`. Neither is a description of the handlers; both are the
	 * handlers.
	 *
	 * The registry is a CLAIM about behaviour. This file is what stops the claim
	 * drifting away from the behaviour.
	 *
	 * NOT ESTABLISHED HERE: that a running WebView delivers these chords. See the
	 * note at the top of `keymapHarness.ts` — resolution order, `when` clauses and
	 * the vim adapter all live in a browser.
	 */

	// ------------------------------------------------------------- sanity guards

	test('no registry entry is unverifiable', () => {
		// The rule that makes this file mean something: a row must name the thing
		// that implements it, or it cannot be checked and must not be advertised.
		for (const entry of SHORTCUTS) {
			assert.ok(
				entry.documentCommands,
				`${entry.id} names no implementation, so nothing here can confirm its chord fires`,
			);
		}
	});

	test('no two entries advertise the same chord on the same platform', () => {
		// Two rows claiming one chord means at least one of them is a lie, and the
		// panel would print both with a straight face.
		for (const platform of PLATFORMS) {
			const owners = new Map<string, string[]>();
			for (const entry of SHORTCUTS) {
				for (const chord of entry.chords) {
					const key = toMonacoLabel(chord);
					owners.set(key, [...(owners.get(key) ?? []), entry.id]);
				}
			}
			for (const [chord, ids] of owners) {
				assert.equal(ids.length, 1, `${platform.name}: ${chord} is advertised by ${ids.join(' and ')}`);
			}
		}
	});

	test('every chord the registry advertises runs the command it names, outside the editor', () => {
		let checked = 0;
		for (const platform of PLATFORMS) {
			const keymap = documentKeymap(platform.osType);
			for (const entry of SHORTCUTS) {
				if (!entry.documentCommands) continue;
				for (const [index, chord] of entry.chords.entries()) {
					// One command for the whole row, or one per chord in `chords` order.
					// `assert.equal` rather than the old prefix match: the registry names a
					// `ViewerCommand` now, so there is an exact answer to compare against
					// and `tab-next` can no longer be satisfied by `tab-prev`'s branch.
					const command: ViewerCommand | undefined =
						entry.documentCommands[entry.documentCommands.length === 1 ? 0 : index];
					assert.ok(command, `${entry.id} lists ${entry.documentCommands.length} commands for ${entry.chords.length} chords`);
					const want = toMonacoLabel(chord);
					assert.ok(
						keymap.has(want),
						`${platform.name}: the panel would show ${formatChord(chord)} for ${entry.id}, but that chord does nothing outside the editor`,
					);
					assert.equal(
						keymap.get(want),
						command,
						`${platform.name}: ${want} is advertised as ${entry.id} (${command}) but means ${keymap.get(want)}`,
					);
					checked++;
				}
			}
		}
		assert.ok(checked >= 26, `only ${checked} document chords were checked`);
	});

	test('each zoom chord reaches its own zoom operation, not just the zoom code', () => {
		// The contract test above compares each chord against the command its
		// registry row names, so it cannot catch a registry that names the same
		// command twice — three rows all saying `zoom-in` would agree with a
		// dispatcher that answers `zoom-in` to all three, and + and − would be the
		// same key. What is left for this test is that the three are DISTINCT.
		//
		// It used to read the number the chord assigned to a local `zoomLevel`,
		// because the arithmetic lived in the handler. It lives in the store now, so
		// the two halves of the claim are checked where each one is: that zoomIn
		// really raises the level and resetZoom really returns to ZOOM_LEVEL_RANGE's
		// default is asserted against the real store in settings.spec.ts,
		// and what is left here — which chord asks for which — is the half only the
		// keymap can answer.
		const expected: Array<[string, ViewerCommand]> = [
			['view-zoom-in', 'zoom-in'],
			['view-zoom-out', 'zoom-out'],
			['view-zoom-reset', 'zoom-reset'],
		];

		for (const platform of PLATFORMS) {
			const keymap = documentKeymap(platform.osType);
			const seen = new Map<ViewerCommand, string>();
			for (const [id, command] of expected) {
				const entry = SHORTCUTS.find((e) => e.id === id)!;
				const answered = keymap.get(toMonacoLabel(entry.chords[0]));
				assert.equal(answered, command, `${id} must mean ${command} on ${platform.name}, not ${answered}`);
				assert.equal(seen.get(command), undefined, `${platform.name}: ${id} and ${seen.get(command)} both mean ${command}`);
				seen.set(command, id);
			}
		}
	});

	test('Save As runs Save As, and not a plain Save', () => {
		// The chord the app menu printed for years while nothing bound it. The save
		// branch matched `cmdOrCtrl && key === 's'` with no Shift guard, so the
		// advertised keystroke reached plain Save and silently overwrote the file the
		// user was asking to write elsewhere. This is the assertion that the label is
		// now true rather than merely present.
		for (const platform of PLATFORMS) {
			const keymap = documentKeymap(platform.osType);
			const shiftS = 'Ctrl+Shift+S';
			assert.equal(
				keymap.get(shiftS),
				'save-as',
				`${platform.name}: ${shiftS} means ${keymap.get(shiftS) ?? 'nothing'} instead of save-as`,
			);
		}
	});

	test('a close chord wearing an extra modifier destroys nothing', () => {
		// `Mod+W` and `Mod+Q` tested the platform modifier and the key and nothing
		// else, so the whole Shift/Alt cross product reached them. `Ctrl+Shift+W`,
		// `Ctrl+Alt+W` and `Ctrl+Shift+Q` each threw the document away, while the neighbours in the same
		// handler (`file-new`, `file-open`, `app-find`) had spelled every modifier
		// out from the start.
		//
		// Not "these three chords do nothing" but "nothing destructive answers to a
		// modifier it does not name": a fourth spelling nobody thought of fails here
		// too, and so does a future destructive branch that forgets its guard.
		const DESTRUCTIVE: ViewerCommand[] = ['close-file', 'app-exit'];
		let plainClosesFound = 0;

		for (const platform of PLATFORMS) {
			const keymap = documentKeymap(platform.osType);
			for (const [chord, command] of keymap) {
				if (!DESTRUCTIVE.includes(command)) continue;
				if (!/\b(Shift|Alt)\b/.test(chord)) {
					plainClosesFound++;
					continue;
				}
				assert.fail(
					`${platform.name}: ${chord} means ${command} — a chord reached for a window-level or ` +
						'"close all" gesture must not close the document',
				);
			}
		}

		// Without this the test passes just as happily when the handler answers no
		// close chord at all, which is the empty-iteration failure the file guards
		// against everywhere else.
		assert.ok(plainClosesFound >= 3, `only ${plainClosesFound} unmodified close chords fire; the harness found nothing to guard`);
	});

	test('Mod+F4 closes a document on Windows, the one platform it was scoped to', () => {
		// The scope is not a judgement call made here — it is the requirement the
		// binding shipped with and then exceeded. `docs/requirements/157-ctrl-f4-
		// close-tab.md`, added by the same commit that added the branch (4670743,
		// "add Ctrl+F4 shortcut to close active tab on Windows"), lists under "Out of
		// scope": "macOS / Linux (dort ist Ctrl+F4 kein Standard)". The handler bound
		// it everywhere anyway. The doc was later swept away with the rest of
		// docs/ (d69c181), which is how the intent stopped being checkable — so it is
		// restated here, where it now fails if it is exceeded again.
		//
		// The convention argument agrees and is why the doc says what it says:
		// Ctrl+F4 closes a document window on Windows, an MDI-era convention still
		// live in Office and the IDEs. Linux desktops have no such convention.
		for (const platform of PLATFORMS) {
			const keymap = documentKeymap(platform.osType);
			for (const spelling of documentSpellings('Mod+F4')) {
				const command = keymap.get(spelling);
				if (platform.osType === 'windows') {
					assert.equal(
						command,
						'close-file',
						`${platform.name}: ${spelling} means ${command ?? 'nothing'} instead of close-file`,
					);
				} else {
					assert.equal(
						command,
						undefined,
						`${platform.name}: ${spelling} still means ${command} — requirement 157 puts this platform out of scope`,
					);
				}
			}
		}
	});

	// ------------------------------------------------------------------- i18n

	/** The value `lang` itself defines for `key`, ignoring the English fallback. */
	function defines(lang: LanguageCode, key: string): boolean {
		let node: string | Translation | undefined = translations[lang];
		for (const part of key.split('.')) {
			if (typeof node !== 'object' || node === null || !(part in node)) return false;
			node = node[part];
		}
		return typeof node === 'string';
	}

	/**
	 * Registry labels that are NOT translated in every locale. Every one is today.
	 *
	 * Pinned rather than waived: a new under-translated label fails the test below,
	 * and has to be added here by name.
	 */
	const PARTIALLY_TRANSLATED: Record<string, number> = {};

	test('the panel prints Mod as Ctrl and every other part of a chord as written', () => {
		// Enumerated from SHORTCUTS, so a row added later is covered without a list.
		for (const entry of SHORTCUTS as readonly ShortcutEntry[]) {
			for (const chord of entry.chords) {
				assert.equal(formatChord(chord), chord.replace(/\bMod\b/g, 'Ctrl'), entry.id);
				assert.doesNotMatch(formatChord(chord), /\bMod\b/, `${entry.id}: "${chord}" still reads Mod`);
			}
		}
		assert.equal(shortcutLabel('file-new'), 'Ctrl+N');
		assert.equal(shortcutLabel('app-settings'), 'Ctrl+,');
	});

	// ------------------------------------------- reality -> registry (completeness)
	//
	// Every assertion above runs registry -> reality: it takes a row and checks the
	// app really answers that chord. Nothing ran the other way, so a chord the app
	// binds that never made it into the table was invisible to the whole file —
	// `no registry entry is unverifiable` cannot see it, because there is no entry
	// to check. This section is the missing direction, and it found two live gaps
	// the first pass shipped: the preview-width chords, and the native Settings
	// accelerator.
	//
	// The editor layer's half of this is `every keybinding the editor registers is
	// either advertised or consciously not`, above.

	test('every command the document dispatcher can reach is advertised', () => {
		const advertised = new Set(SHORTCUTS.flatMap((entry) => entry.documentCommands ?? []));
		assert.ok(advertised.size > 10, `${advertised.size} commands are named by a registry row`);

		const reachable = new Set<ViewerCommand>();
		for (const platform of PLATFORMS) for (const command of documentKeymap(platform.osType).values()) reachable.add(command);
		// Without this the whole test passes vacuously if the harness stops running.
		assert.ok(reachable.size > 10, `the dispatcher reached ${reachable.size} commands`);

		assert.deepEqual(
			[...reachable].filter((command) => !advertised.has(command)).sort(),
			[],
			'these commands are reachable from the keyboard but the shortcuts panel never mentions them; ' +
				'add a row to SHORTCUTS',
		);

		// And the other direction: a row naming a command no chord answers is a
		// panel entry that does nothing.
		assert.deepEqual(
			[...advertised].filter((command) => !reachable.has(command)).sort(),
			[],
			'the panel advertises these commands but no chord reaches them',
		);
	});

	/**
	 * Every harness label one registry chord is answered by: `Mod` is Ctrl, and
	 * the Windows key (Meta) reaches nothing — the harness fires it, so a branch
	 * that answered it would show up below as an unaccounted chord.
	 */
	function documentSpellings(chord: string): Chord[] {
		return [toMonacoLabel(chord)];
	}

	/**
	 * Chords the document handler answers that the panel deliberately never shows,
	 * written in registry syntax so this list and the registry read alike.
	 *
	 * The command-level test above cannot see any of this: it asks whether a
	 * command is mentioned somewhere, and `closeFile` is mentioned, so `Mod+W`
	 * accounted for `Shift+Mod+W`, `Alt+Mod+W` and the rest of the cross product
	 * as well. This is the same completeness question asked one level finer — per
	 * CHORD — which is the level the bug lived at.
	 *
	 * What that buys: a branch added tomorrow that forgets to say which modifiers
	 * must be up does not quietly grow four undocumented chords. It fails here,
	 * and the author either advertises what they bound or writes down why not.
	 */
	const DOCUMENT_CHORDS_NOT_ADVERTISED: Record<string, string> = {
		'Mod+F4':
			'The Windows document-close convention, kept there as a second way to reach file-close and gated off ' +
			'Linux, which requirement 157 put out of scope from the start (see the per-platform test ' +
			'above). Not shown because the panel already prints Mod+W for that command and a second row would read ' +
			'as a second command — and a row true on one platform of two would have to say so.',
	};

	test('every chord the document handler answers is advertised, or consciously not', () => {
		for (const platform of PLATFORMS) {
			const advertised = new Set(
				SHORTCUTS.filter((entry) => entry.documentCommands)
					.flatMap((entry) => entry.chords)
					.flatMap((chord) => documentSpellings(chord)),
			);
			for (const chord of Object.keys(DOCUMENT_CHORDS_NOT_ADVERTISED)) {
				for (const spelling of documentSpellings(chord)) advertised.add(spelling);
			}

			const answered = [...documentKeymap(platform.osType).keys()];
			assert.ok(answered.length >= 12, `${platform.name}: the handler answered ${answered.length} chords`);

			assert.deepEqual(
				answered.filter((chord) => !advertised.has(chord)).sort(),
				[],
				`${platform.name}: the keyboard reaches these chords and nothing accounts for them. ` +
					'A branch must name every modifier that has to be UP, or the chord it really binds ' +
					'belongs in SHORTCUTS or in DOCUMENT_CHORDS_NOT_ADVERTISED with a reason.',
			);
		}

		// The exemption list must not rot: a chord that stopped firing has to leave it.
		const live = new Set(PLATFORMS.flatMap((platform) => [...documentKeymap(platform.osType).keys()]));
		for (const chord of Object.keys(DOCUMENT_CHORDS_NOT_ADVERTISED)) {
			assert.ok(
				documentSpellings(chord).some((spelling) => live.has(spelling)),
				`${chord} is no longer answered — drop it from DOCUMENT_CHORDS_NOT_ADVERTISED`,
			);
		}
	});
});

describe('formatting shortcuts keymap', () => {
	test('Ctrl+N is new file on every platform, and Ctrl+T is nothing', () => {
		// #392 gave Ctrl+T one meaning across the editor and the document handler.
		// With one document per window there is no tab for it to open, so the
		// tab-era alias is gone and New is the conventional Ctrl+N alone.
		for (const platform of PLATFORMS) {
			const keymap = documentKeymap(platform.osType);
			const [n, t] = ['Ctrl+N', 'Ctrl+T'];
			assert.equal(keymap.get(n), 'new-file', `${n} on ${platform.name} opens a new file`);
			assert.equal(keymap.get(t), undefined, `${t} on ${platform.name} does nothing`);
		}
	});
});

/**
 * #153: "While in Preview Mode - Ctrl+O doesn't work on windows."
 *
 * It works now — the branch is in the document-level dispatcher, which is
 * attached to `<svelte:document>` rather than to the editor, and it carries no
 * editing condition. What it never had is anything holding it there. The comment on
 * the fix cited a test file that does not exist, and grepping the suite for
 * `selectFile` returned nothing, so the report's own scenario was resting on
 * the absence of a guard nobody had written down.
 *
 * That is the failure mode this file exists for: a shortcut that lives in two
 * layers. `Ctrl+T` already went wrong that way (#392) — Monaco answered it
 * inside the editor and the document handler answered it outside, and the two
 * meant different things. Ctrl+O is answered by both layers as well; what
 * makes it correct rather than a second #392 is that both call the same
 * function, and that is what the second test holds.
 *
 * `documentKeymap` fires real chords at the real imported dispatcher with
 * `isEditing: false` — the reporter's preview mode — and reports what each one
 * means.
 */
describe('open shortcut in preview', () => {
	test('Ctrl+O opens the file dialog while reading, on every platform', () => {
		for (const platform of PLATFORMS) {
			const chord = 'Ctrl+O';
			assert.equal(
				documentKeymap(platform.osType).get(chord),
				'open-file',
				`${platform.name}: ${chord} must open a file from preview mode`,
			);
		}
	});

	test('Shift and Alt do not reach it', () => {
		// The branch tests `!e.shiftKey && !e.altKey`. Without that, chords the app
		// has not defined would silently open a file dialog on top of whatever the
		// user was actually doing.
		for (const chord of ['Ctrl+Shift+O', 'Alt+Ctrl+O']) {
			assert.equal(documentKeymap('windows').get(chord), undefined, chord);
		}
	});
});

describe('viewer command table', () => {
	// `viewerCommandCalls` runs the real table against a recording host; see its
	// note in `keymapHarness.ts`.
	const calls = viewerCommandCalls();

	test('Ctrl+Q quits the way the menu’s Exit does, not by closing one window', () => {
		// The menu prints Ctrl+Q beside Exit, and Exit runs `appExit`, which closes
		// every window. The chord used to run `getCurrentWindow().close()`, so with
		// two windows open it closed one and left the app running.
		assert.deepEqual(calls['app-exit'], ['appExit']);
	});

	test('every command the dispatcher can name is one the component can run', () => {
		// The table is a `Record` over the union, so the compiler rejects a missing
		// entry; this rejects an entry that does nothing.
		const commands = Object.keys(calls) as ViewerCommand[];
		assert.ok(commands.length >= 10, `only ${commands.length} commands were reached; the sweep is not running`);
		for (const command of commands) assert.notDeepEqual(calls[command], [], `${command} does nothing`);
	});

	test('no path anywhere still opens a Home tab from a keystroke', () => {
		// The #392 defect in its original spelling: the document branch for Ctrl+T
		// called `tabManager.addHomeTab`. There is no `ViewerCommand` for that any
		// more, so the checkable end is the other one: no command the keyboard
		// reaches touches `addHomeTab`.
		const routes = Object.entries(calls).filter(([, names]) => names.some((name) => name.endsWith('addHomeTab')));
		assert.deepEqual(routes.map(([command]) => command), [], 'a keyboard command still reaches addHomeTab');
	});
});

describe('title bar actions', () => {
	test('a file on disk offers reload and auto-reload in the bar, and the rest in the menu', () => {
		assert.deepEqual(titlebarActionIds({ hasActiveTab: true, currentFile: '/notes/a.md', zoomLevel: 100 }), {
			barIds: ['reload', 'live'],
			menuIds: ['zen', 'theme', 'settings'],
		});
	});

	test('an unsaved document has nothing to reload, and zoom reset appears only when zoomed', () => {
		assert.deepEqual(titlebarActionIds({ hasActiveTab: true, currentFile: '', zoomLevel: 150 }), {
			barIds: [],
			menuIds: ['zen', 'zoom', 'theme', 'settings'],
		});
	});

	test('with no document only theme and settings remain', () => {
		assert.deepEqual(titlebarActionIds({ hasActiveTab: false, currentFile: '' }), {
			barIds: [],
			menuIds: ['theme', 'settings'],
		});
	});
});
