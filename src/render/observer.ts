import { layoutParagraph } from '../layout/knuth-plass';
import {
  createBrowserMeasurer,
  type StyleProfile,
  type TextMeasurer,
} from '../measure/measurer';
import { prepareStyledTokens } from '../measure/providers';
import type {
  JustifyController,
  JustifyOptions,
  LineLayout,
  PreparedParagraph,
} from '../types';
import { createCDomRenderer } from './c-dom';
import {
  extractInlineTokens,
  refreshTokenProfiles,
  type TokenMetadata,
} from './inline-tree';
import { createSingleDomRenderer } from './single-dom';

let sharedMeasurer: TextMeasurer | null = null;

function getSharedMeasurer(): TextMeasurer {
  if (!sharedMeasurer) {
    sharedMeasurer = createBrowserMeasurer();
  }
  return sharedMeasurer;
}

function getContentBoxWidth(el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const pl = parseFloat(cs.paddingLeft) || 0;
  const pr = parseFloat(cs.paddingRight) || 0;
  const bl = parseFloat(cs.borderLeftWidth) || 0;
  const br = parseFloat(cs.borderRightWidth) || 0;
  return Math.max(0, rect.width - pl - pr - bl - br);
}

/**
 * Applies Arabic Kashida paragraph justification to `el`.
 * Defaults to `C-DOM` dual-layer mode so selection, find-in-page, and
 * screen readers interact exclusively with clean, unmodified text.
 */
export function justify(
  el: HTMLElement,
  options?: JustifyOptions
): JustifyController {
  const mode = options?.mode ?? 'c-dom';
  const originalHTML = el.innerHTML;
  const originalTextAlign = el.style.textAlign;
  const { tokens, rootProfile: initialRootProfile } = extractInlineTokens(el);

  const measurer = getSharedMeasurer();
  let currentRootProfile: StyleProfile = initialRootProfile;
  let prepared: PreparedParagraph = prepareStyledTokens(
    tokens,
    currentRootProfile,
    measurer,
    options
  );
  let lastLines: LineLayout[] = [];

  const renderer =
    mode === 'single-dom'
      ? createSingleDomRenderer(el, originalHTML, originalTextAlign)
      : createCDomRenderer(el, originalHTML);

  let lastWidth = -1;
  let rafId = 0;
  let destroyed = false;
  const attemptedFontSpecs = new Set<string>();

  function triggerPendingWebFonts(
    rootProf: StyleProfile,
    tokenList: TokenMetadata[]
  ): void {
    if (typeof document === 'undefined' || !document.fonts?.load) return;
    const uniqueFonts = new Set<string>([rootProf.font]);
    for (const t of tokenList) {
      uniqueFonts.add(t.profile.font);
    }

    for (const fontSpec of uniqueFonts) {
      if (attemptedFontSpecs.has(fontSpec)) continue;
      let alreadyLoaded = false;
      try {
        alreadyLoaded = document.fonts.check(fontSpec, 'تتميز');
      } catch {
        alreadyLoaded = true;
      }
      if (!alreadyLoaded) {
        attemptedFontSpecs.add(fontSpec);
        void document.fonts
          .load(fontSpec, 'تتميز')
          .then((faces) => {
            if (!destroyed && faces.length > 0) {
              reprepare();
            }
          })
          .catch(() => {
            // Ignore network/font load errors and retain fallback metrics
          });
      }
    }
  }

  function relayout(): void {
    if (destroyed) return;
    const targetWidth = getContentBoxWidth(el);
    if (targetWidth <= 0) return;
    lastWidth = targetWidth;
    lastLines = layoutParagraph(prepared, targetWidth, options);
    renderer.render(lastLines, prepared.spaceWidth, targetWidth, tokens);
    options?.onLayout?.(lastLines);
  }

  function reprepare(): void {
    if (destroyed) return;
    const prevFamily = currentRootProfile.fontFamily;
    currentRootProfile = refreshTokenProfiles(el, tokens);
    if (currentRootProfile.fontFamily !== prevFamily) {
      attemptedFontSpecs.clear();
    }
    prepared = prepareStyledTokens(
      tokens,
      currentRootProfile,
      measurer,
      options
    );
    relayout();
    triggerPendingWebFonts(currentRootProfile, tokens);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (
    options?.observeResize !== false &&
    typeof ResizeObserver !== 'undefined'
  ) {
    resizeObserver = new ResizeObserver(() => {
      if (destroyed) return;
      const nextWidth = getContentBoxWidth(el);
      if (Math.abs(nextWidth - lastWidth) <= 0.5) {
        return;
      }
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        relayout();
      });
    });
    resizeObserver.observe(el);
  }

  function onFontLoadingDone(): void {
    if (!destroyed) {
      reprepare();
    }
  }

  if (typeof document !== 'undefined' && document.fonts) {
    if (typeof document.fonts.addEventListener === 'function') {
      document.fonts.addEventListener('loadingdone', onFontLoadingDone);
    }
    if (document.fonts.ready) {
      void document.fonts.ready.then(() => {
        if (!destroyed) {
          reprepare();
        }
      });
    }
  }

  relayout();
  triggerPendingWebFonts(currentRootProfile, tokens);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (
      typeof document !== 'undefined' &&
      document.fonts &&
      typeof document.fonts.removeEventListener === 'function'
    ) {
      document.fonts.removeEventListener('loadingdone', onFontLoadingDone);
    }
    renderer.destroy();
  }

  return {
    relayout,
    reprepare,
    getLastLayout: () => lastLines,
    getPrepared: () => prepared,
    destroy,
  };
}
