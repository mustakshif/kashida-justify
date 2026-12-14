import type { LineLayout } from '../types';
import {
  appendMergedInlineItems,
  type RenderableItem,
  type TokenMetadata,
} from './inline-tree';

export interface CDomRenderer {
  render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[]
  ): void;
  destroy(): void;
}

const STYLE_ELEMENT_ATTR = 'data-kashida-styles';

function ensureCDomStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector(`style[${STYLE_ELEMENT_ATTR}]`)) return;

  const style = document.createElement('style');
  style.setAttribute(STYLE_ELEMENT_ATTR, '');
  style.textContent = `
[data-kashida-interactive],
[data-kashida-interactive] * {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  -webkit-text-stroke-color: transparent !important;
  text-decoration: none !important;
  text-decoration-color: transparent !important;
  background: transparent !important;
  background-color: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
  text-shadow: none !important;
}
[data-kashida-interactive]::selection,
[data-kashida-interactive] *::selection {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  background: rgba(37, 99, 235, 0.24);
}
[data-kashida-xray="true"] [data-kashida-interactive],
[data-kashida-xray="true"] [data-kashida-interactive] * {
  color: rgba(239, 68, 68, 0.65) !important;
  -webkit-text-fill-color: rgba(239, 68, 68, 0.65) !important;
}
`;
  document.head.appendChild(style);
}

/**
 * Creates a C-DOM dual-layer renderer inside `hostEl`:
 * - Visual layer (`data-kashida-visual`, `aria-hidden="true"`, `pointer-events: none`)
 *   renders Kashida-stretched text while preserving multi-word inline tags (e.g. <a>).
 * - Interactive layer (`data-kashida-interactive`, `color: transparent`, `position: absolute; inset: 0`)
 *   preserves 100% untouched original text with pure inline `margin-inline-end` word spacers
 *   and suppresses all descendant ink/underlines/backgrounds so layers never ghost or overlap.
 */
export function createCDomRenderer(
  hostEl: HTMLElement,
  originalHTML: string
): CDomRenderer {
  ensureCDomStyles();

  const rootSpan = document.createElement('span');
  rootSpan.setAttribute('data-kashida-root', '');
  rootSpan.style.cssText = 'display: block; position: relative;';

  const visualEl = document.createElement('span');
  visualEl.setAttribute('data-kashida-visual', '');
  visualEl.setAttribute('aria-hidden', 'true');
  visualEl.style.cssText = [
    'display: block',
    'text-align: justify',
    'margin: 0',
    'user-select: none',
    '-webkit-user-select: none',
    'pointer-events: none',
  ].join(';');

  const interactiveEl = document.createElement('span');
  interactiveEl.setAttribute('data-kashida-interactive', '');
  interactiveEl.style.cssText = [
    'display: block',
    'text-align: justify',
    'margin: 0',
    'position: absolute',
    'inset: 0',
    'color: transparent',
  ].join(';');

  rootSpan.appendChild(visualEl);
  rootSpan.appendChild(interactiveEl);
  hostEl.replaceChildren(rootSpan);

  function buildLineItems(
    line: LineLayout,
    tokenOffset: number,
    tokens: TokenMetadata[],
    isInteractive: boolean
  ): RenderableItem[] {
    const items: RenderableItem[] = [];
    for (let i = 0; i < line.words.length; i++) {
      const word = line.words[i]!;
      const opt = line.selectedOptions[i] ?? null;
      const meta = tokens[tokenOffset + i];
      const ancestors = meta ? meta.ancestors : [];

      let leaf: Node;
      if (isInteractive) {
        if (opt !== null) {
          const spacer = document.createElement('span');
          spacer.setAttribute('data-kashida-spacer', '');
          spacer.style.marginInlineEnd = `${opt.deltaWidth.toFixed(2)}px`;
          spacer.textContent = word.raw;
          leaf = spacer;
        } else {
          leaf = document.createTextNode(word.raw);
        }
      } else {
        if (opt !== null) {
          const rendered = opt.renderVisual(word.raw);
          leaf =
            typeof rendered === 'string'
              ? document.createTextNode(rendered)
              : rendered;
        } else {
          leaf = document.createTextNode(word.raw);
        }
      }

      items.push({ leaf, ancestors });
    }
    return items;
  }

  function render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[]
  ): void {
    const visualFrag = document.createDocumentFragment();
    const interactiveFrag = document.createDocumentFragment();

    let pendingVisualItems: RenderableItem[] = [];
    let pendingInteractiveItems: RenderableItem[] = [];
    let hasEmittedChunk = false;

    function flushPending(): void {
      if (pendingVisualItems.length === 0) return;
      if (hasEmittedChunk) {
        visualFrag.appendChild(document.createTextNode(' '));
        interactiveFrag.appendChild(document.createTextNode(' '));
      }
      appendMergedInlineItems(visualFrag, pendingVisualItems, {
        disablePointerEvents: true,
      });
      appendMergedInlineItems(interactiveFrag, pendingInteractiveItems, {
        disablePointerEvents: false,
      });
      pendingVisualItems = [];
      pendingInteractiveItems = [];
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

      const vItems = buildLineItems(line, tokenOffset, tokens, false);
      const iItems = buildLineItems(line, tokenOffset, tokens, true);

      if (isEarlyBreak) {
        flushPending();
        if (hasEmittedChunk) {
          visualFrag.appendChild(document.createTextNode(' '));
          interactiveFrag.appendChild(document.createTextNode(' '));
        }

        const gaps = Math.max(1, line.words.length - 1);
        const safeSpacing = Math.max(
          0,
          (targetWidth - 0.6 - line.stretchedLineWidth) / gaps
        );

        const vSpan = document.createElement('span');
        vSpan.style.wordSpacing = `${safeSpacing.toFixed(2)}px`;
        appendMergedInlineItems(vSpan, vItems, { disablePointerEvents: true });
        visualFrag.appendChild(vSpan);

        const iSpan = document.createElement('span');
        iSpan.style.wordSpacing = `${safeSpacing.toFixed(2)}px`;
        appendMergedInlineItems(iSpan, iItems, { disablePointerEvents: false });
        interactiveFrag.appendChild(iSpan);

        hasEmittedChunk = true;
      } else {
        pendingVisualItems.push(...vItems);
        pendingInteractiveItems.push(...iItems);
      }

      tokenOffset += line.words.length;
    }

    flushPending();

    visualEl.replaceChildren(visualFrag);
    interactiveEl.replaceChildren(interactiveFrag);
  }

  function destroy(): void {
    hostEl.innerHTML = originalHTML;
  }

  return { render, destroy };
}
