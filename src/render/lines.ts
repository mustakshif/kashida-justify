import { distributeInsertions } from '../text/fragments';
import type { LineLayout, StretchOption } from '../types';
import {
  appendMergedInlineItems,
  type AtomicInfo,
  type InlineAncestor,
  type RenderableItem,
  type TokenMetadata,
} from './inline-tree';

export interface LayerOptions {
  /** 'visual' renders stretched glyphs; 'interactive' renders original text + margin spacers */
  kind: 'visual' | 'interactive';
  disablePointerEvents: boolean;
  /** Re-apply original `id` attributes (only one layer may own element identity) */
  keepIds: boolean;
  /** The layer is never copied or read aloud, so it may hold invisible bidi marks */
  bidiMarks?: boolean;
}

const RLM = '\u200F';
const LAST_LETTER_OR_NUMBER_RE = /[\p{L}\p{N}](?=[^\p{L}\p{N}]*$)/u;
const ARABIC_LETTER_RE = /(?=\p{Script=Arabic})\p{L}/u;

/** Whether `raw` ends in a left-to-right or number run (Latin, digits), not an Arabic letter. */
function endsOutsideArabic(raw: string): boolean {
  const m = LAST_LETTER_OR_NUMBER_RE.exec(raw);
  return m !== null && !ARABIC_LETTER_RE.test(m[0]);
}

function cloneAtomic(info: AtomicInfo, keepIds: boolean): Element {
  const clone = info.node.cloneNode(true) as Element;
  clone.setAttribute('data-kashida-atomic', '');
  clone.setAttribute('data-kashida-atomic-id', String(info.atomicId));
  if (!keepIds) {
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  }
  return clone;
}

function brItems(chains: InlineAncestor[][]): RenderableItem[] {
  return chains.map((ancestors) => ({
    leaf: document.createElement('br'),
    ancestors,
    spaceBefore: false,
  }));
}

export interface HangBox {
  /** How far the layer is widened past the line start / end (px) */
  start: number;
  end: number;
}

/**
 * How far to widen the layer so punctuation can hang: the widest start hang of any line and
 * the widest end hang of any justified line (0 when none hangs).
 *
 * Negative margins cannot make punctuation hang: when deciding whether a word still fits,
 * Chromium ignores a negative margin next to it (WebKit ignores a positive trailing one).
 * So the layer is widened by this box and every line is padded back from the widened edges
 * by `box - hang`, never negative, which both engines lay out alike.
 */
export function hangBox(lines: LineLayout[]): HangBox {
  const box = { start: 0, end: 0 };
  for (const l of lines) {
    if (l.hangStart) box.start = Math.max(box.start, l.hangStart);
    if (!l.isLastLine && l.hangEnd) box.end = Math.max(box.end, l.hangEnd);
  }
  return box;
}

/**
 * Inline box padding a line back from an edge of the widened layer (see `hangBox`). Text is
 * never split, so shaping and copying are untouched. The start pad wraps the word's first
 * piece: an empty box after the inter-word space would be laid out at the end of the
 * previous line (Chromium). The end pad is empty and sits before the space.
 */
function hangPad(px: number, side: 'start' | 'end', content?: Node | string): HTMLElement {
  const span = document.createElement('span');
  span.setAttribute('data-kashida-hang', side);
  if (side === 'start') span.style.marginInlineStart = `${px.toFixed(2)}px`;
  else span.style.marginInlineEnd = `${px.toFixed(2)}px`;
  if (content) span.append(content);
  return span;
}

const NON_WORD_CHAR_RE = /[^\p{L}\p{M}\p{N}]/u;

/**
 * Whether the browser may break inside this piece of a word: after a hyphen or dash
 * (`Knuth–Plass`), a slash, and the like. The first and last character of the word do not
 * count (a break there is the space's). Errs toward true; the wrapper is harmless.
 */
function breaksInside(text: string, first: boolean, last: boolean): boolean {
  const inner = text.slice(first ? 1 : 0, last ? -1 : undefined);
  return NON_WORD_CHAR_RE.test(inner);
}

/** Lines break only between words, as laid out: no wrap opportunity inside the word. */
function noWrap(leaf: Node): HTMLElement {
  const span = document.createElement('span');
  span.style.whiteSpace = 'nowrap';
  span.appendChild(leaf);
  return span;
}

/** Builds the render items of one word (one item per fragment) for the given layer. */
function buildWordItems(
  token: TokenMetadata,
  raw: string,
  opt: StretchOption | null,
  layer: LayerOptions,
  spaceBefore: boolean,
  /** Pads before / after the word at a line edge (0: none) */
  startPad = 0,
  endPad = 0
): RenderableItem[] {
  const frags = token.fragments;
  const items: RenderableItem[] = [];
  const push = (leaf: Node, idx: number) =>
    items.push({
      leaf: frags[idx]!.atomic || !breaksInside(frags[idx]!.text, idx === 0, idx === frags.length - 1)
        ? leaf
        : noWrap(leaf),
      ancestors: frags[idx]!.ancestors,
      spaceBefore: idx === 0 && spaceBefore,
    });
  const withHangEnd = (): RenderableItem[] => {
    if (startPad > 0.005 && items[0]) {
      items[0].leaf = hangPad(startPad, 'start', items[0].leaf);
    }
    if (endPad > 0.005) {
      // An empty box after a left-to-right word stays beside that word in bidi reordering,
      // inside the line rather than at its end (both engines). A right-to-left mark puts it
      // at the end; only the visual layer may hold one (WebKit copies it).
      const mark = layer.bidiMarks && endsOutsideArabic(raw) ? RLM : undefined;
      items.push({
        leaf: hangPad(endPad, 'end', mark),
        ancestors: frags[frags.length - 1]!.ancestors,
        spaceBefore: false,
      });
    }
    return items;
  };

  if (layer.kind === 'interactive') {
    frags.forEach((f, idx) => {
      let leaf: Node = f.atomic
        ? cloneAtomic(f.atomic, layer.keepIds)
        : document.createTextNode(f.text);
      if (opt !== null && idx === frags.length - 1) {
        const spacer = document.createElement('span');
        spacer.setAttribute('data-kashida-spacer', '');
        spacer.style.marginInlineEnd = `${opt.deltaWidth.toFixed(2)}px`;
        spacer.appendChild(leaf);
        leaf = spacer;
      }
      push(leaf, idx);
    });
    return withHangEnd();
  }

  const rendered = opt ? opt.renderVisual(raw) : raw;
  if (typeof rendered === 'string') {
    const pieces =
      frags.length === 1
        ? [rendered]
        : distributeInsertions(
            frags.map((f) => f.text),
            rendered
          );
    frags.forEach((f, idx) => {
      push(
        f.atomic
          ? cloneAtomic(f.atomic, layer.keepIds)
          : document.createTextNode(pieces[idx]!),
        idx
      );
    });
  } else {
    frags.forEach((f, idx) => {
      if (f.atomic) {
        push(cloneAtomic(f.atomic, layer.keepIds), idx);
      } else if (frags.length === 1) {
        push(rendered, idx);
      } else {
        // Multi-fragment word: give every text fragment its own copy of the styled shell
        const shell = rendered.cloneNode(false) as HTMLElement;
        shell.textContent = f.text;
        push(shell, idx);
      }
    });
  }
  return withHangEnd();
}

/** Counts characters that CSS `word-spacing` widens (U+0020 gaps plus in-word NBSPs). */
function countWordSeparators(line: LineLayout): number {
  let nbsp = 0;
  for (const w of line.words) {
    for (const ch of w.raw) if (ch === '\u00A0') nbsp++;
  }
  return line.words.length - 1 + nbsp;
}

const EARLY_BREAK_ATTR = 'data-kashida-early-break';

/** A line too wide at natural spacing, whose spaces the layout tightens to fit. */
function isCompressed(line: LineLayout): boolean {
  return !line.isLastLine && line.extraWordSpacing < 0;
}

/**
 * Lines the browser would not wrap where the solver did, so each is set in an inline span
 * with its own `word-spacing` (see `padEarlyBreak`): compressed lines, and lines whose next
 * word would still fit (rare DP-chosen early breaks), as the browser would see them in the
 * widened layer: the pads of this line and the next word's start pad stay in place (each
 * edge's hang + pad = box). The next word's own end pad is left out: WebKit ignores a word's
 * trailing margin when testing whether the word fits.
 */
export function earlyBreakLines(
  lines: LineLayout[],
  spaceWidth: number,
  targetWidth: number,
  box: HangBox
): boolean[] {
  return lines.map((line, m) => {
    if (line.isLastLine || m === lines.length - 1) return false;
    if (isCompressed(line)) return true;
    const nextLine = lines[m + 1]!;
    const nextWord = nextLine.words[0];
    if (!nextWord) return false;
    const nextOpt = nextLine.selectedOptions[0] ?? null;
    const nextWordTotalW =
      nextWord.baseWidth +
      (nextOpt ? nextOpt.deltaWidth : 0) +
      (box.start > 0 ? box.start - (nextLine.hangStart ?? 0) : 0);
    return (
      line.stretchedLineWidth +
        (line.words[line.words.length - 1]?.spaceAfter ?? spaceWidth) +
        nextWordTotalW <=
      targetWidth + 1
    );
  });
}

/**
 * Sets a line's span to just under the target width so the browser wraps where the solver
 * did: an early break is padded out to it, a compressed line tightened (negative residual)
 * into it.
 */
function padEarlyBreak(
  span: HTMLElement,
  line: LineLayout,
  targetWidth: number,
  hostWordSpacing: number
): void {
  const room = targetWidth - 0.6 - line.stretchedLineWidth;
  const residual = isCompressed(line) ? room : Math.max(0, room);
  const separators = countWordSeparators(line);
  if (separators > 0) {
    span.style.wordSpacing = `${(hostWordSpacing + residual / separators).toFixed(2)}px`;
  } else {
    span.style.marginInlineEnd = `${residual.toFixed(2)}px`;
  }
}

/**
 * Whether two layouts of the same prepared words render the same DOM, apart from the padding
 * of early-break and compressed lines (which follows the width): the same words on every
 * line, the very same stretch options, the same hangs, the same lines compressed. A new `prepare()` makes new options, so fonts and
 * option changes never compare equal.
 */
export function sameRendering(a: LineLayout[], b: LineLayout[]): boolean {
  if (a.length !== b.length) return false;
  for (let m = 0; m < a.length; m++) {
    const x = a[m]!;
    const y = b[m]!;
    if (
      x.words.length !== y.words.length ||
      x.isLastLine !== y.isLastLine ||
      (x.hangStart ?? 0) !== (y.hangStart ?? 0) ||
      (x.hangEnd ?? 0) !== (y.hangEnd ?? 0) ||
      isCompressed(x) !== isCompressed(y)
    ) {
      return false;
    }
    for (let i = 0; i < x.words.length; i++) {
      if (x.words[i] !== y.words[i] || x.selectedOptions[i] !== y.selectedOptions[i]) return false;
    }
  }
  return true;
}

/**
 * Re-pads the early-break lines of a layer rendered by `renderLines` from the same lines,
 * for a new width: the only part of the DOM that depends on the width itself.
 */
export function repadEarlyBreaks(
  layer: ParentNode,
  lines: LineLayout[],
  earlyBreaks: boolean[],
  targetWidth: number,
  hostWordSpacing: number
): void {
  const spans = layer.querySelectorAll<HTMLElement>(`[${EARLY_BREAK_ATTR}]`);
  let k = 0;
  lines.forEach((line, m) => {
    if (earlyBreaks[m] && spans[k]) padEarlyBreak(spans[k++]!, line, targetWidth, hostWordSpacing);
  });
}

/**
 * Renders laid-out lines of one layer into `target` as a single soft-wrapping inline flow.
 * Compressed lines and lines whose next word would still fit (rare DP-chosen early breaks)
 * are wrapped in an inline `<span>` that sets the line just under the target width so the
 * browser wraps there too: `word-spacing` when the line has separators (negative on a
 * compressed line), `margin-inline-end` for a single-word line.
 */
export function renderLines(
  target: DocumentFragment,
  lines: LineLayout[],
  spaceWidth: number,
  targetWidth: number,
  tokens: TokenMetadata[],
  layer: LayerOptions,
  hostWordSpacing: number,
  /** `hangBox(lines)`: how far the layer is widened past each edge */
  box: HangBox = { start: 0, end: 0 },
  /** Precomputed `earlyBreakLines(lines, spaceWidth, targetWidth, box)` */
  earlyBreaks: boolean[] = earlyBreakLines(lines, spaceWidth, targetWidth, box)
): void {
  const appendOpts = {
    disablePointerEvents: layer.disablePointerEvents,
    keepIds: layer.keepIds,
  };
  let pending: RenderableItem[] = [];
  let tokenOffset = 0;
  let atParagraphStart = true;
  let prevEndedWithBreak = false;

  function flush(): void {
    if (pending.length === 0) return;
    appendMergedInlineItems(target, pending, appendOpts);
    pending = [];
  }

  for (let m = 0; m < lines.length; m++) {
    const line = lines[m]!;

    const isEarlyBreak = earlyBreaks[m]!;

    const lineItems: RenderableItem[] = [];
    for (let i = 0; i < line.words.length; i++) {
      const word = line.words[i]!;
      const token = tokens[tokenOffset + i]!;
      const opt = line.selectedOptions[i] ?? null;
      lineItems.push(...brItems(token.breaksBefore));
      const spaceBefore =
        !atParagraphStart &&
        !prevEndedWithBreak &&
        token.breaksBefore.length === 0;
      lineItems.push(
        ...buildWordItems(
          token,
          word.raw,
          opt,
          layer,
          spaceBefore,
          i === 0 && box.start > 0 ? box.start - (line.hangStart ?? 0) : 0,
          i === line.words.length - 1 && box.end > 0 && !line.isLastLine
            ? box.end - (line.hangEnd ?? 0)
            : 0
        )
      );
      lineItems.push(...brItems(token.breaksAfter));
      atParagraphStart = false;
      prevEndedWithBreak = token.breaksAfter.length > 0;
    }

    if (isEarlyBreak) {
      flush();
      // Keep the inter-line space outside the padded span so it is not widened
      const first = lineItems[0];
      if (first && first.spaceBefore) {
        target.appendChild(document.createTextNode(' '));
        first.spaceBefore = false;
      }
      const span = document.createElement('span');
      span.setAttribute(EARLY_BREAK_ATTR, '');
      padEarlyBreak(span, line, targetWidth, hostWordSpacing);
      appendMergedInlineItems(span, lineItems, appendOpts);
      target.appendChild(span);
    } else {
      pending.push(...lineItems);
    }

    tokenOffset += line.words.length;
  }

  flush();
}
