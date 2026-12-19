/**
 * Which elements of someone else's page the extension takes over. A page carries no
 * `data-kashida` markers, so a paragraph qualifies only when it is plainly a paragraph of
 * Arabic running text that the site itself already justifies (or, opted in, sets flush to
 * the start of the line), and holds nothing but inline text the library can rebuild.
 */

/** Tags that hold running text or headings; a candidate must also be a leaf block (see isLeafBlock). */
export const CANDIDATE_SELECTOR = 'p, li, blockquote, dd, figcaption, div, td, h1';

export function isHeading(el: Element): boolean {
  return el.tagName.toUpperCase() === 'H1';
}

/** Never touched: editable text, code, interface chrome, and the library's own output. */
const EXCLUDED_ANCESTORS = [
  '[contenteditable]:not([contenteditable="false"])',
  'pre',
  'code',
  'nav',
  'button',
  'form',
  'svg',
  'math',
  '[data-kashida-root]',
].join(', ');

/** Descendants that make a paragraph more than inline text. */
const NON_TEXT_DESCENDANTS = new Set([
  'PRE', 'CODE', 'KBD', 'SAMP', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON', 'IFRAME',
  'VIDEO', 'AUDIO', 'CANVAS', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'RUBY', 'TABLE',
  'SCRIPT', 'STYLE', 'TEMPLATE',
]);

/** Replaced or empty inline elements the library lays out as fixed-width atoms. */
const ATOMIC_INLINE = new Set(['BR', 'WBR', 'IMG']);

// Arabic-script letters (no digits, marks or punctuation)
const ARABIC_LETTER_RE = /[\u0620-\u064A\u066E-\u06D3\u06D5\u06EE-\u06FF\u0750-\u077F\u08A0-\u08C9]/g;
const LETTER_RE = /\p{L}/gu;

/** Enough Arabic letters for a paragraph of two lines or more. */
export const MIN_ARABIC_LETTERS = 60;
/** Enough Arabic letters for a multi-word heading that may wrap. */
export const MIN_HEADING_ARABIC_LETTERS = 15;
/** Share of the letters that must be Arabic. */
export const MIN_ARABIC_SHARE = 0.6;

export interface CandidateOptions {
  /** Also take over paragraphs the site sets flush right (start-aligned in RTL). */
  includeStart: boolean;
}

/** Cheap text test, run before any style is read. */
export function isArabicRunningText(text: string, minLetters = MIN_ARABIC_LETTERS): boolean {
  const arabic = text.match(ARABIC_LETTER_RE)?.length ?? 0;
  if (arabic < minLetters) return false;
  const letters = text.match(LETTER_RE)?.length ?? 0;
  return arabic / letters >= MIN_ARABIC_SHARE;
}

/** The site's own alignment for the paragraph, as the extension may take it over. */
export function alignmentQualifies(style: CSSStyleDeclaration, options: CandidateOptions): boolean {
  if (style.direction !== 'rtl') return false;
  const align = style.textAlign;
  if (align === 'justify') return true;
  return options.includeStart && (align === 'start' || align === 'right');
}

/** Every descendant is inline text markup, so the library can rebuild the paragraph. */
function isLeafBlock(el: HTMLElement): boolean {
  for (const child of el.querySelectorAll('*')) {
    if (NON_TEXT_DESCENDANTS.has(child.tagName.toUpperCase())) return false;
    if (ATOMIC_INLINE.has(child.tagName)) continue;
    const display = getComputedStyle(child).display;
    // Hidden text (screen-reader labels) would turn visible once rebuilt
    if (display !== 'inline') return false;
  }
  return true;
}

/** How far up, and how far back among siblings, to look for floats. */
const FLOAT_SEARCH_DEPTH = 3;
const FLOAT_SEARCH_SIBLINGS = 8;

/**
 * A float beside the paragraph shortens some of its lines, while the library lays every
 * line out at the full content width: the breaks would not match. A float can only push
 * into content after it, so it is an earlier sibling of the paragraph or of an ancestor.
 */
function besideFloat(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  let node: Element | null = el;
  for (let depth = 0; node && depth < FLOAT_SEARCH_DEPTH; depth++, node = node.parentElement) {
    let sib = node.previousElementSibling;
    for (let n = 0; sib && n < FLOAT_SEARCH_SIBLINGS; n++, sib = sib.previousElementSibling) {
      if (getComputedStyle(sib).float === 'none') continue;
      const f = sib.getBoundingClientRect();
      if (f.bottom > box.top + 1 && f.top < box.bottom - 1) return true;
    }
  }
  return false;
}

export function isCandidate(el: HTMLElement, options: CandidateOptions): boolean {
  const heading = isHeading(el);
  const minLetters = heading ? MIN_HEADING_ARABIC_LETTERS : MIN_ARABIC_LETTERS;
  if (!isArabicRunningText(el.textContent ?? '', minLetters)) return false;
  if (el.closest(EXCLUDED_ANCESTORS)) return false;
  const style = getComputedStyle(el);
  if (style.display !== 'block' && style.display !== 'list-item') return false;
  if (!alignmentQualifies(style, options)) return false;
  if (!isLeafBlock(el)) return false;
  if (heading) {
    const lh = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 16;
    if (el.getBoundingClientRect().height < lh * 1.5) return false;
  }
  return !besideFloat(el);
}

/** Candidates in `root` (itself included), in document order. */
export function findCandidates(root: ParentNode, options: CandidateOptions): HTMLElement[] {
  const found: HTMLElement[] = [];
  if (root instanceof HTMLElement && root.matches(CANDIDATE_SELECTOR) && isCandidate(root, options)) {
    found.push(root);
  }
  for (const el of root.querySelectorAll<HTMLElement>(CANDIDATE_SELECTOR)) {
    if (isCandidate(el, options)) found.push(el);
  }
  return found;
}
