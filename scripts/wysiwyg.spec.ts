import assert from 'node:assert/strict';
import { describe, onTestFinished, test } from 'vitest';

import { Editor, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx, rootCtx } from '@milkdown/kit/core';
import { Selection } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import { getMarkdown } from '@milkdown/kit/utils';

import { blankAreaCaret, focusEditor, placeCaret } from '../src/lib/utils/editorFocus.js';
import { imageViews, loneImageTag, resolveImageSrc } from '../src/lib/utils/localImages.js';
import { splitFrontMatter, withLineEnding, wysiwygStringifyOptions } from '../src/lib/utils/wysiwygMarkdown.js';
import { readSource, sampleFiles } from './sourceTree.js';

/*
 * WYSIWYG round-trip: Milkdown parses a document and re-serializes it through
 * remark-stringify, and that re-serialization is what a save writes back. An
 * edited file must not come back reformatted, so the serializer options in
 * `wysiwygMarkdown.ts` pin the markers to the document's own. These tests drive
 * the real Milkdown parse -> serialize in jsdom and pin exactly which
 * constructs survive byte-for-byte and which ones Milkdown's parser drops.
 */

/** Serialize `body` through the real Milkdown parse -> serialize, with the editor's options. */
async function serializeBody(body: string): Promise<string> {
	const editor = await Editor.make()
		.config((ctx) => {
			ctx.set(rootCtx, document.createElement('div'));
			ctx.set(defaultValueCtx, body);
			ctx.update(remarkStringifyOptionsCtx, (prev) => ({ ...prev, ...wysiwygStringifyOptions(body) }));
		})
		.use(commonmark)
		.use(gfm)
		.create();
	const result = editor.action(getMarkdown());
	void editor.destroy();
	return result;
}

/**
 * The editor's full pipeline: split the leading front matter block off, run
 * the body through Milkdown, and re-attach the block verbatim, in the
 * document's own line ending.
 */
async function roundTrip(markdown: string): Promise<string> {
	const { frontMatter, body, lineEnding } = splitFrontMatter(markdown);
	return frontMatter + withLineEnding(await serializeBody(body), lineEnding);
}

describe('constructs that round-trip unchanged', () => {
	const stable: [string, string][] = [
		['nested bullet lists', '- a\n- b\n  - c\n    - d\n- e\n'],
		['nested ordered lists', '1. First\n2. Second\n   1. Nested\n   2. Nested two\n3. Third\n'],
		['ordered lists starting past one', '7. Seven\n8. Eight\n'],
		['ordered lists with a paren marker', '1) One\n2) Two\n'],
		['task lists', '- [x] done\n- [ ] todo\n  - [x] nested\n'],
		['backtick code fences', '```js\nconst x = 1;\n```\n'],
		['links with titles', '[text](https://example.com "Title")\n'],
		['images with titles', '![alt](../pics/x.png "Title")\n'],
		['soft line breaks', 'one\ntwo\n'],
		['hard line breaks (backslash)', 'one\\\ntwo\n'],
		['inline html', 'a <kbd>Ctrl</kbd> b\n'],
		['html blocks', '<details>\n<summary>x</summary>\n\nbody\n\n</details>\n'],
		['mixed emphasis markers', '*i* _i_ **b** __b__ ***both***\n'],
		['blockquotes', '> quote\n>\n> second paragraph\n'],
		['strikethrough', '~~struck~~\n'],
		['angle autolinks', '<https://example.com>\n'],
		['escaped markers', '\\*not italic\\*\n'],
		['empty documents', ''],
	];

	for (const [name, markdown] of stable) {
		test(name, async () => {
			assert.equal(await roundTrip(markdown), markdown);
		});
	}
});

describe('front matter round-trips through the editor pipeline', () => {
	// Front matter never reaches Milkdown: the editor splits it off, hands the
	// body to Milkdown, and re-attaches the block verbatim. These edge cases
	// must survive byte for byte, line ending included.
	const preserved: [string, string][] = [
		['YAML front matter', '---\ntitle: x\n---\n\n# H\n'],
		['front matter with a nested list', '---\ntitle: x\ntags:\n  - a\n  - b\n---\n\n# H\n'],
		['a --- rule in the body after the front matter', '---\ntitle: x\n---\n\n# H\n\n---\n\nbody\n'],
		['front matter only', '---\ntitle: x\n---\n'],
		['front matter with no body after the blank line', '---\ntitle: x\n---\n\n'],
		['CRLF front matter and body', '---\r\ntitle: x\r\n---\r\n\r\n# H\r\n'],
		['CRLF front matter only', '---\r\ntitle: x\r\n---\r\n'],
		['a BOM and trailing whitespace on the opening fence', '\uFEFF--- \ntitle: x\n---\n\n# H\n'],
	];

	for (const [name, markdown] of preserved) {
		test(name, async () => {
			assert.equal(await roundTrip(markdown), markdown);
		});
	}
});

describe('fences that are plain body, not front matter', () => {
	// The preview's rule leaves these with the body, so the editor hands them
	// to Milkdown untouched and they round-trip (or mangle) like any other
	// prose or thematic break — never as a preserved metadata block. Pinned so
	// a change to the split (or the preview) is noticed.
	const body: [string, string, string][] = [
		['unclosed --- block is plain body', '---\ntitle: x\n# H\n', '---\n\ntitle: x\n\n# H\n'],
		['TOML +++ block is plain body', '+++\ntitle = "x"\n+++\n\n# H\n', '+++\ntitle = "x"\n+++\n\n# H\n'],
	];

	for (const [name, markdown, expected] of body) {
		test(name, async () => {
			assert.equal(await roundTrip(markdown), expected);
		});
	}
});

describe('CRLF line endings', () => {
	// The serializer always emits LF; the editor re-ends the body with the
	// document's own line ending, so a CRLF file stays CRLF whether it has
	// front matter or not.
	const crlf: [string, string][] = [
		['a CRLF document without front matter', '# H\r\n\r\n- one\r\n- two\r\n'],
		['a CRLF document with emphasis', '**bold** and *italic*\r\n'],
	];

	for (const [name, markdown] of crlf) {
		test(name, async () => {
			assert.equal(await roundTrip(markdown), markdown);
		});
	}
});

describe('constructs Milkdown drops on round-trip', () => {
	// These change because remark-parse (or Milkdown's schema) discards the
	// spelling; each is pinned to its actual output so a change here is noticed.
	const lossy: [string, string, string][] = [
		['asterisk bullets become dashes', '* a\n* b\n', '- a\n- b\n'],
		['plus bullets become dashes', '+ a\n+ b\n', '- a\n- b\n'],
		['lazy `1.` numbering is renumbered', '1. Alpha\n1. Bravo\n1. Charlie\n', '1. Alpha\n2. Bravo\n3. Charlie\n'],
		['tables are padded', '| A | B |\n|---|---|\n| 1 | 2 |\n', '| A | B |\n| - | - |\n| 1 | 2 |\n'],
		['aligned tables are padded and re-aligned', '| L | C | R |\n|:---|:---:|---:|\n| a | b | 1 |\n', '| L  |  C  |  R |\n| :- | :-: | -: |\n| a  |  b  |  1 |\n'],
		['tilde fences become backticks', '~~~md\ncode\n~~~\n', '```md\ncode\n```\n'],
		['indented code becomes fenced', '    indented\n    code\n', '```\nindented\ncode\n```\n'],
		['two-space hard breaks become backslashes', 'one  \ntwo\n', 'one\\\ntwo\n'],
		['`***` and `___` rules become `---`', '---\n\n***\n\n___\n', '---\n\n---\n\n---\n'],
		['setext headings become ATX', 'Title\n=====\n', '# Title\n'],
		['wikilinks are escaped', '[[a|b]]\n', '\\[\\[a|b]]\n'],
		['bare URLs become autolinks', 'https://example.com\n', '<https://example.com>\n'],
	];

	for (const [name, markdown, expected] of lossy) {
		test(name, async () => {
			assert.equal(await roundTrip(markdown), expected);
		});
	}
});

describe('sample files', () => {
	test('every sample round-trips through the real pipeline', async () => {
		for (const path of sampleFiles()) {
			const original = readSource(path);
			const result = await roundTrip(original);
			// The parse -> serialize must not throw and must yield markdown; the
			// stability of each construct is pinned by the two suites above.
			assert.equal(typeof result, 'string');
		}
	}, 30000);

	test('the one sample Milkdown fully represents is byte-stable', async () => {
		// Every other sample carries tables, maths, wikilinks or a non-UTF-8
		// encoding, which the "constructs Milkdown drops" suite covers. Front
		// matter no longer disqualifies one: the split above preserves it.
		const original = readSource('samples/encoding-cp1252.md');
		assert.equal(await roundTrip(original), original);
	});
});

describe('opening WYSIWYG and switching back', () => {
	test('does not change a document the editor can represent', async () => {
		// WysiwygEditor reports a change only for an edit the user actually made
		// (its teardown emit is gated on a doc change), and only when the
		// serialized markdown differs from what it was seeded with — the report is
		// what marks the tab dirty. A byte-stable round trip is therefore exactly
		// the guarantee that opening and closing without editing is a no-op.
		const representable = [
			'# Heading\n\n- one\n- two\n\n**bold** and *italic*\n',
			'- [ ] task\n\n```js\ncode();\n```\n',
			'[link](https://example.com)\n\n![alt](img.png)\n',
			'---\ntitle: x\n---\n\n# Heading\n\n- one\n- two\n',
		];
		for (const markdown of representable) {
			assert.equal(await roundTrip(markdown), markdown);
		}
	});
});

describe('the caret is ready without a click', () => {
	/** A real editor mounted the way WysiwygEditor mounts it: inside a scrolling surface. */
	async function mountEditor(markdown: string) {
		const surface = document.createElement('div');
		document.body.append(surface);
		const editor = await Editor.make()
			.config((ctx) => {
				ctx.set(rootCtx, surface);
				ctx.set(defaultValueCtx, markdown);
			})
			.use(commonmark)
			.use(gfm)
			.create();
		const view = editor.action((ctx) => ctx.get(editorViewCtx));
		onTestFinished(() => {
			void editor.destroy();
			surface.remove();
		});
		return { surface, view };
	}

	/** The page around the text: Milkdown's wrapper, outside the editable itself. */
	function page(view: EditorView): HTMLElement {
		const wrapper = view.dom.parentElement;
		assert.ok(wrapper);
		return wrapper;
	}

	// The app opened as "Untitled" but swallowed every keystroke until the user
	// found the first line and clicked exactly on it; New did the same.
	test('a new document takes the keyboard with the caret at the start', async () => {
		const { view } = await mountEditor('');
		focusEditor(view);
		assert.equal(document.activeElement, view.dom);
		assert.equal(view.state.selection.from, Selection.atStart(view.state.doc).from);
	});

	test('an opened document takes the keyboard at the top', async () => {
		const { view } = await mountEditor('# Title\n\nbody\n');
		focusEditor(view);
		assert.equal(document.activeElement, view.dom);
		assert.equal(view.state.selection.$from.parent.textContent, 'Title');
	});

	test('a press below the last line puts the caret at the end', async () => {
		const { surface, view } = await mountEditor('one\n\ntwo\n');
		// jsdom lays nothing out, so the editable is a zero box at the origin and
		// any press further down is below its last line.
		const pos = blankAreaCaret(view, surface, { target: page(view), clientX: 50, clientY: 400, offsetX: 50 });
		assert.equal(pos, Selection.atEnd(view.state.doc).from);
		assert.ok(pos !== null);
		placeCaret(view, pos);
		assert.equal(document.activeElement, view.dom);
		assert.equal(view.state.selection.$from.parent.textContent, 'two');
	});

	test('a press in the text is left to the editor', async () => {
		const { surface, view } = await mountEditor('one\n');
		const text = view.dom.querySelector('p');
		assert.ok(text);
		assert.equal(blankAreaCaret(view, surface, { target: text, clientX: 0, clientY: 0, offsetX: 0 }), null);
	});

	test('a press on the scrollbar or outside the surface is not a page press', async () => {
		const { surface, view } = await mountEditor('one\n');
		Object.defineProperty(surface, 'clientWidth', { configurable: true, value: 600 });
		assert.equal(blankAreaCaret(view, surface, { target: surface, clientX: 605, clientY: 400, offsetX: 605 }), null);
		assert.equal(blankAreaCaret(view, surface, { target: document.body, clientX: 0, clientY: 400, offsetX: 0 }), null);
	});
});

describe('images show what the document points at', () => {
	// After the preview went, nothing resolved an image path: a relative `src`
	// loaded against the app's own origin and every local image was a broken
	// icon. A README's lone `<img width="128">` showed as its HTML source.
	const asset = (path: string) => `asset://${path}`;

	test('a relative path resolves against the document folder', () => {
		assert.equal(resolveImageSrc('assets/logo.png', 'C:\\docs\\README.md', asset), 'asset://C:\\docs\\assets\\logo.png');
		assert.equal(resolveImageSrc('./a b.png', '/home/n/notes.md', asset), 'asset:///home/n/a b.png');
		assert.equal(resolveImageSrc('../img/x%20y.png?raw=true', 'C:\\docs\\sub\\a.md', asset), 'asset://C:\\docs\\img\\x y.png');
		assert.equal(resolveImageSrc('../../../x.png', 'C:\\a.md', asset), 'asset://C:\\x.png');
	});

	test('absolute paths and file URLs load from disk; web URLs as they are', () => {
		assert.equal(resolveImageSrc('D:\\pics\\x.png', 'C:\\a.md', asset), 'asset://D:\\pics\\x.png');
		assert.equal(resolveImageSrc('file:///C:/pics/x%20y.png', '', asset), 'asset://C:/pics/x y.png');
		assert.equal(resolveImageSrc('/srv/x.png', '/home/n/a.md', asset), 'asset:///srv/x.png');
		for (const url of ['https://example.com/x.png', 'data:image/png;base64,AA==', 'asset://localhost/x']) {
			assert.equal(resolveImageSrc(url, 'C:\\a.md', asset), url);
		}
	});

	test('a path with nothing to resolve against is left alone', () => {
		// An unsaved document has no folder; on Windows `/x.png` names a repository root.
		assert.equal(resolveImageSrc('logo.png', '', asset), 'logo.png');
		assert.equal(resolveImageSrc('/docs/x.png', 'C:\\repo\\README.md', asset), '/docs/x.png');
	});

	test('only a lone img tag counts as an image', () => {
		assert.deepEqual(loneImageTag(' <img src="a.png" width="128" alt="A chucao"> '), {
			src: 'a.png',
			alt: 'A chucao',
			title: '',
			width: '128',
			height: '',
		});
		for (const html of ['<p><img src="a.png"></p>', '<img src="a.png"><img src="b.png">', '<img src="a.png"> text', '<details>', '<br>']) {
			assert.equal(loneImageTag(html), null, html);
		}
	});

	test('the editor draws both kinds of image, and saves the document unchanged', async () => {
		const markdown = [
			'# Title',
			'',
			'<img src="assets/icon.png" width="128" alt="Icon">',
			'',
			'![Shot](shots/a.png "A")',
			'',
			'<details>',
			'<summary>x</summary>',
			'',
			'body',
			'',
			'</details>',
			'',
		].join('\n');
		const root = document.createElement('div');
		document.body.append(root);
		const editor = await Editor.make()
			.config((ctx) => {
				ctx.set(rootCtx, root);
				ctx.set(defaultValueCtx, markdown);
				ctx.update(remarkStringifyOptionsCtx, (prev) => ({ ...prev, ...wysiwygStringifyOptions(markdown) }));
			})
			.use(commonmark)
			.use(gfm)
			.use(imageViews({ documentPath: () => 'C:\\repo\\README.md', toAssetUrl: asset }))
			.create();
		onTestFinished(() => {
			void editor.destroy();
			root.remove();
		});

		// `img[src]`: ProseMirror adds bare separator images of its own.
		const images = [...root.querySelectorAll('img[src]')];
		assert.deepEqual(
			images.map((img) => [img.getAttribute('src'), img.getAttribute('width'), img.getAttribute('alt')]),
			[
				['asset://C:\\repo\\assets\\icon.png', '128', 'Icon'],
				['asset://C:\\repo\\shots\\a.png', null, 'Shot'],
			],
		);
		// Other HTML is still shown as its source.
		assert.ok([...root.querySelectorAll('span[data-type="html"]')].some((span) => span.textContent?.startsWith('<details>')));
		assert.equal(editor.action(getMarkdown()), markdown);
	});
});
