import { htmlSchema, imageSchema } from '@milkdown/kit/preset/commonmark';
import { $view } from '@milkdown/kit/utils';
import type { Node } from '@milkdown/prose/model';
import type { NodeViewConstructor } from '@milkdown/prose/view';

/**
 * Showing a document's images in the editor.
 *
 * Milkdown renders an image as `<img src>` with the URL exactly as the Markdown
 * wrote it, and a relative path resolves against the app's own origin, so every
 * local image was a broken icon. The paths are resolved here against the
 * document's folder and served through the `asset:` protocol (`convertFileSrc`),
 * which `asset_protocol.rs` answers.
 *
 * Raw HTML is shown as its source, which is right for most of it but not for a
 * lone `<img>`: READMEs use one to give an image a size, and GitHub shows it as
 * the image. `loneImageTag` picks exactly that case out, and nothing else.
 */

/** URLs the webview can load as they are. */
const LOADABLE_AS_IS = /^(https?:|data:|blob:|asset:)/i;

const WINDOWS_ABSOLUTE = /^[a-zA-Z]:[\\/]/;
const UNC = /^\\\\/;

/**
 * The URL an image `src` loads from, given the document it is written in.
 *
 * `toAssetUrl` turns a file path into an `asset:` URL (`convertFileSrc` in the
 * app). Anything it cannot place is returned unchanged: a relative path in a
 * document that has not been saved yet has no folder to be relative to, and a
 * root-relative `/img.png` names a repository root this cannot know.
 */
export function resolveImageSrc(src: string, documentPath: string, toAssetUrl: (path: string) => string): string {
	const raw = src.trim();
	if (raw === '' || LOADABLE_AS_IS.test(raw)) return raw;

	let path: string;
	if (/^file:\/\//i.test(raw)) {
		path = decodeSafely(raw.replace(/^file:\/\/(localhost)?/i, ''));
		// `file:///C:/x.png` leaves `/C:/x.png`.
		if (/^\/[a-zA-Z]:/.test(path)) path = path.slice(1);
	} else if (WINDOWS_ABSOLUTE.test(raw) || UNC.test(raw)) {
		path = raw;
	} else if (raw.startsWith('/')) {
		// Absolute on Linux; root-relative in a repository on Windows.
		if (WINDOWS_ABSOLUTE.test(documentPath) || UNC.test(documentPath)) return raw;
		path = raw;
	} else {
		if (!documentPath) return raw;
		path = joinPath(folderOf(documentPath), decodeSafely(raw.replace(/[?#].*$/, '')));
	}
	return toAssetUrl(path);
}

function decodeSafely(value: string): string {
	try {
		return decodeURI(value);
	} catch {
		return value;
	}
}

function separatorOf(path: string): '\\' | '/' {
	// `C:` alone (the folder of `C:\a.md`) carries no separator to copy.
	return path.includes('\\') || /^[a-zA-Z]:$/.test(path) ? '\\' : '/';
}

function folderOf(path: string): string {
	const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
	return cut < 0 ? '' : path.slice(0, cut);
}

/** `folder` joined with a relative path, `.` and `..` resolved, in `folder`'s separator. */
function joinPath(folder: string, relative: string): string {
	const separator = separatorOf(folder);
	const parts = folder.split(/[\\/]/);
	for (const part of relative.split(/[\\/]/)) {
		if (part === '' || part === '.') continue;
		// Never climb past the root (`C:` or the empty first segment of `/`).
		if (part === '..') {
			if (parts.length > 1) parts.pop();
			continue;
		}
		parts.push(part);
	}
	return parts.join(separator);
}

export type LoneImage = {
	readonly src: string;
	readonly alt: string;
	readonly title: string;
	readonly width: string;
	readonly height: string;
};

/**
 * The image an HTML snippet is, when it is one `<img>` tag and nothing else
 * (whitespace aside). Anything more — a `<p>` around it, two images, text — is
 * left as source.
 */
export function loneImageTag(html: string): LoneImage | null {
	const trimmed = html.trim();
	if (!/^<img\b[^>]*>$/i.test(trimmed)) return null;
	const template = document.createElement('template');
	template.innerHTML = trimmed;
	const nodes = [...template.content.childNodes];
	if (nodes.length !== 1 || !(nodes[0] instanceof HTMLImageElement)) return null;
	const img = nodes[0];
	return {
		src: img.getAttribute('src') ?? '',
		alt: img.getAttribute('alt') ?? '',
		title: img.getAttribute('title') ?? '',
		width: img.getAttribute('width') ?? '',
		height: img.getAttribute('height') ?? '',
	};
}

/** How a view finds out which document it is drawing. */
export type ImageContext = {
	readonly documentPath: () => string;
	readonly toAssetUrl: (path: string) => string;
};

function setOptional(img: HTMLImageElement, name: string, value: string): void {
	if (value) img.setAttribute(name, value);
	else img.removeAttribute(name);
}

/** The node view for Markdown's own `![alt](src "title")`. */
export function imageNodeView(context: ImageContext): NodeViewConstructor {
	return (initial) => {
		const dom = document.createElement('img');
		const draw = (node: Node) => {
			dom.src = resolveImageSrc(String(node.attrs.src ?? ''), context.documentPath(), context.toAssetUrl);
			setOptional(dom, 'alt', String(node.attrs.alt ?? ''));
			setOptional(dom, 'title', String(node.attrs.title ?? ''));
		};
		draw(initial);
		return {
			dom,
			update: (node) => {
				if (node.type !== initial.type) return false;
				draw(node);
				return true;
			},
		};
	};
}

/**
 * The node view for raw HTML: a lone `<img>` drawn as the image it is, anything
 * else as its source, the way Milkdown's own `toDOM` shows it.
 */
export function htmlNodeView(context: ImageContext): NodeViewConstructor {
	return (initial) => {
		const value = String(initial.attrs.value ?? '');
		const image = loneImageTag(value);
		let dom: HTMLElement;
		if (image) {
			const img = document.createElement('img');
			img.src = resolveImageSrc(image.src, context.documentPath(), context.toAssetUrl);
			setOptional(img, 'alt', image.alt);
			setOptional(img, 'title', image.title);
			setOptional(img, 'width', image.width);
			setOptional(img, 'height', image.height);
			img.dataset.type = 'html';
			dom = img;
		} else {
			dom = document.createElement('span');
			dom.dataset.type = 'html';
			dom.dataset.value = value;
			dom.textContent = value;
		}
		return {
			dom,
			// A changed snippet may change between image and source: draw it anew.
			update: (node) => node.type === initial.type && node.attrs.value === value,
		};
	};
}

/** Both views, as Milkdown plugins for `Editor.use`. */
export function imageViews(context: ImageContext) {
	return [
		$view(imageSchema.node, () => imageNodeView(context)),
		$view(htmlSchema.node, () => htmlNodeView(context)),
	].flat();
}
