import type { LineLayout } from '../types';
import type { TokenMetadata } from './inline-tree';
import { renderLines, repadEarlyBreaks, type HangBox } from './lines';

export interface CDomRenderer {
  render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[],
    hostWordSpacing: number,
    /** Render the visual layer now and the interactive layer once the width settles */
    deferInteractive: boolean,
    earlyBreaks: boolean[],
    box: HangBox
  ): void;
  /**
   * Updates the DOM for `lines` that render like the current ones (see `sameRendering`) at a
   * new width: only the padding of early-break lines changes.
   */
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
 * How long the width must stay put before a deferred interactive layer is rendered. Its text
 * never changes with the width, only its spacers, so during a resize it can wait; that halves
 * the text the browser reshapes per frame and leaves the accessibility tree alone.
 */
export const INTERACTIVE_SETTLE_MS = 150;

/** Interactions that hit-test or place a caret in the interactive layer: it must be current. */
const FLUSH_EVENTS = ['pointerdown', 'selectstart', 'focusin', 'contextmenu'] as const;

const STYLE_ELEMENT_ATTR = 'data-kashida-styles';

/** Injects the layer styles once per document, and once per shadow root hosting a paragraph. */
function ensureCDomStyles(hostEl: HTMLElement): void {
  if (typeof document === 'undefined') return;
  const root = hostEl.getRootNode();
  const inShadow = typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot;
  const scope: ParentNode = inShadow ? (root as ShadowRoot) : document;
  if (scope.querySelector(`style[${STYLE_ELEMENT_ATTR}]`)) return;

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
[data-kashida-interactive] [data-kashida-atomic] {
  opacity: 0 !important;
}
[data-kashida-xray="true"] [data-kashida-interactive],
[data-kashida-xray="true"] [data-kashida-interactive] * {
  color: rgba(239, 68, 68, 0.65) !important;
  -webkit-text-fill-color: rgba(239, 68, 68, 0.65) !important;
}
`;
  if (inShadow) (root as ShadowRoot).prepend(style);
  else document.head.appendChild(style);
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
  ensureCDomStyles(hostEl);

  const rootSpan = document.createElement('span');
  rootSpan.setAttribute('data-kashida-root', '');
  rootSpan.style.cssText = 'display: block; position: relative;';

  const visualEl = document.createElement('span');
  visualEl.setAttribute('data-kashida-visual', '');
  visualEl.setAttribute('aria-hidden', 'true');
  // Cloned links, inputs and other focusables in the visual copy must never take focus
  visualEl.setAttribute('inert', '');
  visualEl.style.cssText = [
    'display: block',
    'text-align: justify !important',
    // The browser must break greedily where the solver's widths say; text-wrap: pretty or
    // balance inherited from the host would pick other break points
    'text-wrap: wrap',
    'margin: 0',
    'user-select: none',
    '-webkit-user-select: none',
    'pointer-events: none',
  ].join(';');

  const interactiveEl = document.createElement('span');
  interactiveEl.setAttribute('data-kashida-interactive', '');
  interactiveEl.style.cssText = [
    'display: block',
    'text-align: justify !important',
    'text-wrap: wrap',
    'margin: 0',
    'position: absolute',
    'inset: 0',
    'color: transparent',
  ].join(';');

  rootSpan.appendChild(visualEl);
  rootSpan.appendChild(interactiveEl);
  hostEl.replaceChildren(rootSpan);

  interface InteractiveRender {
    lines: LineLayout[];
    spaceWidth: number;
    targetWidth: number;
    tokens: TokenMetadata[];
    hostWordSpacing: number;
    earlyBreaks: boolean[];
    box: HangBox;
  }
  /** The interactive layer's render, waiting for the width to settle (null: up to date). */
  let pendingInteractive: InteractiveRender | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function flushInteractive(): void {
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
    const job = pendingInteractive;
    pendingInteractive = null;
    if (!job) return;
    const { box } = job;
    interactiveEl.style.insetInlineStart = `${(-box.start).toFixed(2)}px`;
    interactiveEl.style.insetInlineEnd = `${(-box.end).toFixed(2)}px`;
    interactiveEl.style.overflow = '';
    const interactiveFrag = document.createDocumentFragment();
    renderLines(interactiveFrag, job.lines, job.spaceWidth, job.targetWidth, job.tokens, {
      kind: 'interactive',
      disablePointerEvents: false,
      keepIds: true,
    }, job.hostWordSpacing, box, job.earlyBreaks);
    interactiveEl.replaceChildren(interactiveFrag);
  }

  /** Renders the interactive layer now, or once the width has settled. */
  function scheduleInteractive(job: InteractiveRender, defer: boolean): void {
    pendingInteractive = job;
    if (!defer) {
      flushInteractive();
      return;
    }
    // The old lines rewrap at the new width and may run past the paragraph: keep them inside
    // so they never add scrollable overflow while they wait
    interactiveEl.style.overflow = 'clip';
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = setTimeout(flushInteractive, INTERACTIVE_SETTLE_MS);
  }

  for (const type of FLUSH_EVENTS) hostEl.addEventListener(type, flushInteractive, true);

  function render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[],
    // Read by the caller in the batched read phase, so rendering never forces a style recalc
    hostWordSpacing: number,
    deferInteractive: boolean,
    earlyBreaks: boolean[],
    box: HangBox
  ): void {
    // Widen both layers into the room punctuation hangs into (see hangBox)
    visualEl.style.marginInlineStart = box.start > 0 ? `${(-box.start).toFixed(2)}px` : '';
    visualEl.style.marginInlineEnd = box.end > 0 ? `${(-box.end).toFixed(2)}px` : '';
    const visualFrag = document.createDocumentFragment();
    renderLines(visualFrag, lines, spaceWidth, targetWidth, tokens, {
      kind: 'visual',
      disablePointerEvents: true,
      keepIds: false,
      bidiMarks: true,
    }, hostWordSpacing, box, earlyBreaks);
    visualEl.replaceChildren(visualFrag);
    scheduleInteractive(
      { lines, spaceWidth, targetWidth, tokens, hostWordSpacing, earlyBreaks, box },
      deferInteractive
    );
  }

  function repad(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    hostWordSpacing: number,
    earlyBreaks: boolean[],
    box: HangBox
  ): void {
    repadEarlyBreaks(visualEl, lines, earlyBreaks, targetWidth, hostWordSpacing);
    if (pendingInteractive) {
      // Still waiting: render it later at this width, and keep waiting for the width to settle
      scheduleInteractive(
        { ...pendingInteractive, lines, targetWidth, hostWordSpacing, earlyBreaks, box },
        true
      );
    } else {
      repadEarlyBreaks(interactiveEl, lines, earlyBreaks, targetWidth, hostWordSpacing);
    }
  }

  function destroy(): void {
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
    pendingInteractive = null;
    for (const type of FLUSH_EVENTS) hostEl.removeEventListener(type, flushInteractive, true);
    hostEl.innerHTML = originalHTML;
  }

  return { render, repad, destroy };
}
