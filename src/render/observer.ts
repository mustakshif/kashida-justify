import { layoutParagraph } from '../layout/knuth-plass';
import {
  createBrowserMeasurer,
  type StyleProfile,
  type TextMeasurer,
} from '../measure/measurer';
import { prepareStyledTokens, type StyledTokenInput } from '../measure/providers';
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

/**
 * Layout (untransformed) content-box width in px. `getBoundingClientRect()` keeps sub-pixel
 * precision but includes CSS transforms such as `scale()`; when it disagrees with the
 * integer `offsetWidth` by a pixel or more, a transform is in play and `offsetWidth` wins.
 * A vertical scrollbar is excluded too.
 */
function getContentBoxWidth(el: HTMLElement): number {
  const rectWidth = el.getBoundingClientRect().width;
  const borderBox =
    Math.abs(rectWidth - el.offsetWidth) < 1 ? rectWidth : el.offsetWidth;
  const cs = getComputedStyle(el);
  const pl = parseFloat(cs.paddingLeft) || 0;
  const pr = parseFloat(cs.paddingRight) || 0;
  const bl = parseFloat(cs.borderLeftWidth) || 0;
  const br = parseFloat(cs.borderRightWidth) || 0;
  const scrollbar = Math.max(0, el.offsetWidth - el.clientWidth - bl - br);
  return Math.max(0, borderBox - pl - pr - bl - br - scrollbar);
}

function toStyledInputs(tokens: TokenMetadata[]): StyledTokenInput[] {
  return tokens.map((t) => ({
    raw: t.raw,
    profile: t.profile,
    fragments:
      t.fragments.length > 1 || t.fragments[0]?.atomic
        ? t.fragments.map((f) => ({
            text: f.text,
            profile: f.profile,
            fixedWidth: f.atomic ? f.atomic.width : undefined,
          }))
        : undefined,
    forcedBreakAfter: t.breaksAfter.length > 0,
  }));
}

/** Live controllers by host element, so a second justify() call replaces the first. */
const activeControllers = new WeakMap<HTMLElement, JustifyController>();

/**
 * Applies Arabic Kashida paragraph justification to `el`.
 * Defaults to `C-DOM` dual-layer mode so selection, find-in-page, and
 * screen readers interact exclusively with clean, unmodified text.
 *
 * The paragraph's children are rebuilt from clones: event listeners and JS references
 * attached to the original inline elements do not carry over (attach them to `el` via
 * delegation instead). Calling `justify()` again on the same element destroys the
 * previous controller first.
 */
export function justify(
  el: HTMLElement,
  options?: JustifyOptions
): JustifyController {
  activeControllers.get(el)?.destroy();
  const mode = options?.mode ?? 'c-dom';
  const originalHTML = el.innerHTML;
  const originalTextAlign = el.style.textAlign;
  const { tokens, rootProfile: initialRootProfile } = extractInlineTokens(el);

  const measurer = getSharedMeasurer();
  let currentRootProfile: StyleProfile = initialRootProfile;
  let prepared: PreparedParagraph = prepareStyledTokens(
    toStyledInputs(tokens),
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
      toStyledInputs(tokens),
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
    if (activeControllers.get(el) === controller) {
      activeControllers.delete(el);
    }
  }

  const controller: JustifyController = {
    relayout,
    reprepare,
    getLastLayout: () => lastLines,
    getPrepared: () => prepared,
    destroy,
  };
  activeControllers.set(el, controller);
  return controller;
}
