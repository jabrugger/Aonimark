import { Selection, TextSelection } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';

/**
 * Gives the editor the keyboard, so a document is ready to type into the
 * moment it appears — on launch, after New, after Open. The caret goes to the
 * start: a fresh document is empty, and an opened one is read from the top.
 */
export function focusEditor(view: EditorView): void {
	view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)).scrollIntoView());
	view.focus();
}

type PointerDown = {
	readonly target: EventTarget | null;
	readonly clientX: number;
	readonly clientY: number;
	/** Offset inside `target`, used to tell a scrollbar press from a page press. */
	readonly offsetX: number;
};

/**
 * Where a press on the page around the text should put the caret, or `null`
 * when the press is the editor's own business (it landed in the text) or not a
 * page press at all (the scrollbar, something outside the surface).
 *
 * The text column is narrower and usually shorter than the window, so most of
 * the window is page, not text, and a press there used to do nothing at all.
 * Now it lands on the nearest line: beside a line goes to that line, below
 * the last one goes to the end of the document.
 */
export function blankAreaCaret(view: EditorView, surface: HTMLElement, press: PointerDown): number | null {
	const target = press.target;
	if (!(target instanceof Node) || !surface.contains(target)) return null;
	if (view.dom.contains(target)) return null;
	if (target === surface && press.offsetX >= surface.clientWidth) return null;

	const box = view.dom.getBoundingClientRect();
	if (press.clientY >= box.bottom) return Selection.atEnd(view.state.doc).from;
	if (press.clientY < box.top) return Selection.atStart(view.state.doc).from;

	const left = Math.min(Math.max(press.clientX, box.left + 1), box.right - 1);
	const hit = view.posAtCoords({ left, top: press.clientY });
	return hit ? hit.pos : Selection.atEnd(view.state.doc).from;
}

/** Puts the caret at `pos` and gives the editor the keyboard. */
export function placeCaret(view: EditorView, pos: number): void {
	const selection = TextSelection.near(view.state.doc.resolve(pos));
	view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
	view.focus();
}
