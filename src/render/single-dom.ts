import type { LineLayout } from '../types';
import {
  appendMergedInlineItems,
  type RenderableItem,
  type TokenMetadata,
} from './inline-tree';

export interface SingleDomRenderer {
  render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[]
  ): void;
  destroy(): void;
}

/**
 * Lightweight single-DOM soft-wrap renderer.
 * Injects U+0640 directly into a single justified flow without per-line block
 * elements, coalesces multi-word inline tags, and strips U+0640 on `copy` and `dragstart`.
 */
export function createSingleDomRenderer(
  hostEl: HTMLElement,
  originalHTML: string,
  originalTextAlign: string
): SingleDomRenderer {
  hostEl.style.textAlign = 'justify';

  function stripTatweelFromSelection(): string {
    const sel = window.getSelection()?.toString() ?? '';
    return sel.replace(/\u0640/g, '');
  }

  function onCopy(e: ClipboardEvent): void {
    const clean = stripTatweelFromSelection();
    if (clean && e.clipboardData) {
      e.clipboardData.setData('text/plain', clean);
      e.preventDefault();
    }
  }

  function onDragStart(e: DragEvent): void {
    const clean = stripTatweelFromSelection();
    if (clean && e.dataTransfer) {
      e.dataTransfer.setData('text/plain', clean);
    }
  }

  hostEl.addEventListener('copy', onCopy);
  hostEl.addEventListener('dragstart', onDragStart);

  function render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[]
  ): void {
    const frag = document.createDocumentFragment();
    let pendingItems: RenderableItem[] = [];
    let hasEmittedChunk = false;

    function flushPending(): void {
      if (pendingItems.length === 0) return;
      if (hasEmittedChunk) {
        frag.appendChild(document.createTextNode(' '));
      }
      appendMergedInlineItems(frag, pendingItems, {
        disablePointerEvents: false,
      });
      pendingItems = [];
      hasEmittedChunk = true;
    }

    let tokenOffset = 0;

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
        const opt = line.selectedOptions[i] ?? null;
        const meta = tokens[tokenOffset + i];
        const ancestors = meta ? meta.ancestors : [];

        let leaf: Node;
        if (opt !== null) {
          const rendered = opt.renderVisual(word.raw);
          leaf =
            typeof rendered === 'string'
              ? document.createTextNode(rendered)
              : rendered;
        } else {
          leaf = document.createTextNode(word.raw);
        }
        lineItems.push({ leaf, ancestors });
      }

      if (isEarlyBreak) {
        flushPending();
        if (hasEmittedChunk) {
          frag.appendChild(document.createTextNode(' '));
        }
        const gaps = Math.max(1, line.words.length - 1);
        const safeSpacing = Math.max(
          0,
          (targetWidth - 0.6 - line.stretchedLineWidth) / gaps
        );
        const span = document.createElement('span');
        span.style.wordSpacing = `${safeSpacing.toFixed(2)}px`;
        appendMergedInlineItems(span, lineItems, {
          disablePointerEvents: false,
        });
        frag.appendChild(span);
        hasEmittedChunk = true;
      } else {
        pendingItems.push(...lineItems);
      }

      tokenOffset += line.words.length;
    }

    flushPending();
    hostEl.replaceChildren(frag);
  }

  function destroy(): void {
    hostEl.removeEventListener('copy', onCopy);
    hostEl.removeEventListener('dragstart', onDragStart);
    hostEl.style.textAlign = originalTextAlign;
    hostEl.innerHTML = originalHTML;
  }

  return { render, destroy };
}
