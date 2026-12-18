import type { LineLayout } from '../types';
import type { TokenMetadata } from './inline-tree';
import { renderLines, repadEarlyBreaks, type HangBox } from './lines';

export interface SingleDomRenderer {
  render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[],
    hostWordSpacing: number,
    deferInteractive: boolean,
    earlyBreaks: boolean[],
    box: HangBox
  ): void;
  /** See `CDomRenderer.repad`. */
  repad(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    hostWordSpacing: number,
    earlyBreaks: boolean[],
    box: HangBox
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
  originalHTML: string
): SingleDomRenderer {
  // Sites may force their alignment with !important (Al Jazeera's line-clamped card titles
  // carry `text-align: right !important`); the solver's lines only fit when justified
  const originalTextAlign = hostEl.style.getPropertyValue('text-align');
  const originalTextAlignPriority = hostEl.style.getPropertyPriority('text-align');
  hostEl.style.setProperty('text-align', 'justify', 'important');
  // Greedy wrapping only: text-wrap: pretty or balance would move the solver's breaks
  const originalTextWrap = hostEl.style.getPropertyValue('text-wrap');
  const originalTextWrapPriority = hostEl.style.getPropertyPriority('text-wrap');
  hostEl.style.setProperty('text-wrap', 'wrap', 'important');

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
    hostWordSpacing: number,
    _deferInteractive: boolean,
    earlyBreaks: boolean[],
    box: HangBox
  ): void {
    const frag = document.createDocumentFragment();
    renderLines(frag, lines, spaceWidth, targetWidth, tokens, {
      kind: 'visual',
      disablePointerEvents: false,
      keepIds: true,
    }, hostWordSpacing, box, earlyBreaks);
    if (box.start > 0 || box.end > 0) {
      // Punctuation hangs past a line edge: one block for the whole paragraph, widened into
      // the hang room (see hangBox)
      const wrapper = document.createElement('span');
      wrapper.setAttribute('data-kashida-hang-box', '');
      wrapper.style.cssText = `display: block; margin-inline: ${(-box.start).toFixed(2)}px ${(-box.end).toFixed(2)}px`;
      wrapper.appendChild(frag);
      hostEl.replaceChildren(wrapper);
    } else {
      hostEl.replaceChildren(frag);
    }
  }

  function repad(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    hostWordSpacing: number,
    earlyBreaks: boolean[],
    _box: HangBox
  ): void {
    repadEarlyBreaks(hostEl, lines, earlyBreaks, targetWidth, hostWordSpacing);
  }

  function destroy(): void {
    hostEl.removeEventListener('copy', onCopy);
    hostEl.removeEventListener('dragstart', onDragStart);
    if (originalTextAlign) hostEl.style.setProperty('text-align', originalTextAlign, originalTextAlignPriority);
    else hostEl.style.removeProperty('text-align');
    if (originalTextWrap) hostEl.style.setProperty('text-wrap', originalTextWrap, originalTextWrapPriority);
    else hostEl.style.removeProperty('text-wrap');
    hostEl.innerHTML = originalHTML;
  }

  return { render, repad, destroy };
}
