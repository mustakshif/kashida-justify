import type { LineLayout } from '../types';
import type { TokenMetadata } from './inline-tree';
import { renderLines } from './lines';

export interface SingleDomRenderer {
  render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[],
    hostWordSpacing: number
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
    tokens: TokenMetadata[],
    // Read by the caller in the batched read phase, so rendering never forces a style recalc
    hostWordSpacing: number
  ): void {
    const frag = document.createDocumentFragment();
    renderLines(frag, lines, spaceWidth, targetWidth, tokens, {
      kind: 'visual',
      disablePointerEvents: false,
      keepIds: true,
    }, hostWordSpacing);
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
