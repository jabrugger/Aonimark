import { parserCtx } from '@milkdown/kit/core';
import { $prose } from '@milkdown/kit/utils';
import { Slice, type Node as ProseNode } from '@milkdown/prose/model';
import { Plugin, PluginKey } from '@milkdown/prose/state';

/**
 * Paste Markdown syntax as formatted content in the WYSIWYG editor.
 *
 * Milkdown's built-in `clipboard` plugin only parses `text/plain` as Markdown
 * when `text/html` is completely absent, and wraps anything copied from VS Code
 * in a fenced code block (including `.md` and `.txt` files). Many real-world
 * sources — browsers, chat apps, web editors, VS Code — put both `text/plain`
 * and plain-looking `text/html` on the clipboard, so pasted Markdown used to
 * land as raw `# Heading` and `**bold**` text instead of formatted content.
 *
 * This plugin runs ahead of `clipboard` and parses the clipboard's `text/plain`
 * through Milkdown's own Markdown parser whenever:
 * - the clipboard came from VS Code in a Markdown or plain-text mode;
 * - there is no `text/html` (pure plain text); or
 * - `text/html` carries no rich formatting of its own (or is an explicitly
 *   Markdown-tagged code block) and the plain text actually contains Markdown
 *   syntax.
 *
 * Pasting inside a code block, pasting ProseMirror's own internal slice,
 * pasting rich HTML from a formatted page, and pasting non-Markdown code from
 * VS Code or a `<pre>` block all fall through unchanged.
 */

const MARKDOWN_PASTE_KEY = new PluginKey('AONIMARK_MARKDOWN_PASTE');

const MARKDOWN_VSCODE_MODES = new Set(['markdown', 'md', 'plaintext', 'text']);

const RICH_HTML_SELECTOR =
	'h1, h2, h3, h4, h5, h6, strong, em, i, u, s, del, ul, ol, li, blockquote, table, hr, a[href], img';

const MARKDOWN_CLASS_PATTERN = /\b(?:language|lang)-(?:markdown|md)\b/i;

function parseVscodeMode(raw: string): string | null {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === 'object' && 'mode' in parsed && typeof parsed.mode === 'string') {
			return parsed.mode.trim().toLowerCase();
		}
	} catch {
		// Malformed metadata: treat as absent.
	}
	return null;
}

function isPlainBoldWrapper(el: Element): boolean {
	if (el.id.startsWith('docs-internal-guid')) return true;
	const style = el.getAttribute('style') ?? '';
	return /font-weight\s*:\s*(?:normal|400)\b/i.test(style);
}

/**
 * Inspects clipboard `text/html` to decide whether it carries genuine rich
 * formatting (or a non-Markdown `<pre>` code block) that should be preserved
 * instead of re-parsing `text/plain` as Markdown.
 */
export function classifyClipboardHtml(html: string): 'none' | 'prosemirror' | 'markdown-code' | 'rich' | 'plain' {
	if (!html.trim()) return 'none';
	if (html.includes('data-pm-slice')) return 'prosemirror';

	const template = document.createElement('template');
	template.innerHTML = html;
	const root = template.content;

	if (root.querySelector(RICH_HTML_SELECTOR)) return 'rich';
	for (const b of root.querySelectorAll('b')) {
		if (!isPlainBoldWrapper(b)) return 'rich';
	}

	const codeContainers = root.querySelectorAll('pre, code');
	if (codeContainers.length > 0) {
		for (const el of codeContainers) {
			if (MARKDOWN_CLASS_PATTERN.test(el.className)) return 'markdown-code';
		}
		if (root.querySelector('pre')) return 'rich';
	}

	return 'plain';
}

/**
 * Whether a ProseMirror document parsed from Markdown contains any formatting
 * or block structure beyond plain unstyled paragraphs.
 */
export function hasMarkdownStructure(doc: ProseNode): boolean {
	let structured = false;
	doc.descendants((node) => {
		if (structured) return false;
		if (node.isBlock && node.type.name !== 'paragraph') {
			structured = true;
			return false;
		}
		if (node.type.name === 'image' || node.marks.length > 0) {
			structured = true;
			return false;
		}
		return true;
	});
	return structured;
}

/**
 * Turns a parsed Markdown document into a Paste slice: a single paragraph
 * opens on both sides so inline Markdown (`**bold**`, `[link](url)`) merges
 * into the current line; blocks and multi-paragraph pastes stay closed.
 */
export function sliceFromParsedDoc(doc: ProseNode): Slice {
	if (doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph') {
		return new Slice(doc.content, 1, 1);
	}
	return new Slice(doc.content, 0, 0);
}

export const markdownPastePlugin = $prose((ctx) => {
	return new Plugin({
		key: MARKDOWN_PASTE_KEY,
		props: {
			handlePaste: (view, event) => {
				const editable = view.props.editable?.(view.state) ?? true;
				const { clipboardData } = event;
				if (!editable || !clipboardData) return false;
				if (view.state.selection.$from.node().type.spec.code) return false;

				const text = clipboardData.getData('text/plain');
				if (!text) return false;

				const vscodeRaw = clipboardData.getData('vscode-editor-data');
				const vscodeMode = vscodeRaw ? parseVscodeMode(vscodeRaw) : null;
				const isVscodeMarkdown = vscodeMode !== null && MARKDOWN_VSCODE_MODES.has(vscodeMode);
				if (vscodeRaw && !isVscodeMarkdown) return false;

				const htmlKind = isVscodeMarkdown
					? 'none'
					: classifyClipboardHtml(clipboardData.getData('text/html'));
				if (htmlKind === 'prosemirror' || htmlKind === 'rich') return false;

				const parser = ctx.get(parserCtx);
				const normalized = text.replace(/\r\n?/g, '\n');
				const parsed = parser(normalized);
				if (!parsed || typeof parsed === 'string' || parsed.childCount === 0) return false;

				if (!isVscodeMarkdown && !hasMarkdownStructure(parsed)) return false;

				try {
					view.dispatch(view.state.tr.replaceSelection(sliceFromParsedDoc(parsed)));
					return true;
				} catch {
					return false;
				}
			},
		},
	});
});
