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

/** Builds the render items of one word (one item per fragment) for the given layer. */
function buildWordItems(
  token: TokenMetadata,
  raw: string,
  opt: StretchOption | null,
  layer: LayerOptions,
  spaceBefore: boolean
): RenderableItem[] {
  const frags = token.fragments;
  const items: RenderableItem[] = [];
  const push = (leaf: Node, idx: number) =>
    items.push({
      leaf,
      ancestors: frags[idx]!.ancestors,
      spaceBefore: idx === 0 && spaceBefore,
    });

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
    return items;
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
  return items;
}

/** Counts characters that CSS `word-spacing` widens (U+0020 gaps plus in-word NBSPs). */
function countWordSeparators(line: LineLayout): number {
  let nbsp = 0;
  for (const w of line.words) {
    for (const ch of w.raw) if (ch === '\u00A0') nbsp++;
  }
  return line.words.length - 1 + nbsp;
}

/**
 * Renders laid-out lines of one layer into `target` as a single soft-wrapping inline flow.
 * Lines whose next word would still fit (rare DP-chosen early breaks) are wrapped in an
 * inline `<span>` that pads the line to the target width so the browser wraps there too:
 * `word-spacing` when the line has separators, `margin-inline-end` for a single-word line.
 */
export function renderLines(
  target: DocumentFragment,
  lines: LineLayout[],
  spaceWidth: number,
  targetWidth: number,
  tokens: TokenMetadata[],
  layer: LayerOptions,
  hostWordSpacing: number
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

    let isEarlyBreak = false;
    if (!line.isLastLine && m < lines.length - 1) {
      const nextLine = lines[m + 1]!;
      const nextWord = nextLine.words[0];
      if (nextWord) {
        const nextOpt = nextLine.selectedOptions[0] ?? null;
        const nextWordTotalW =
          nextWord.baseWidth + (nextOpt ? nextOpt.deltaWidth : 0);
        if (
          line.stretchedLineWidth + spaceWidth + nextWordTotalW <=
          targetWidth + 1
        ) {
          isEarlyBreak = true;
        }
      }
    }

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
      lineItems.push(...buildWordItems(token, word.raw, opt, layer, spaceBefore));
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
      const residual = Math.max(0, targetWidth - 0.6 - line.stretchedLineWidth);
      const separators = countWordSeparators(line);
      const span = document.createElement('span');
      if (separators > 0) {
        span.style.wordSpacing = `${(hostWordSpacing + residual / separators).toFixed(2)}px`;
      } else {
        span.style.marginInlineEnd = `${residual.toFixed(2)}px`;
      }
      appendMergedInlineItems(span, lineItems, appendOpts);
      target.appendChild(span);
    } else {
      pending.push(...lineItems);
    }

    tokenOffset += line.words.length;
  }

  flush();
}
