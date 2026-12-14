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
import {
  isNearViewport,
  observeIntersection,
  observeResize,
  runLayoutBatch,
  scheduleLayout,
  cancelLayout,
  unobserveIntersection,
  unobserveResize,
  type LayoutJob,
} from './scheduler';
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

function loadedFaceCount(): number {
  if (typeof document === 'undefined' || !document.fonts) return 0;
  let n = 0;
  try {
    document.fonts.forEach((face) => {
      if (face.status === 'loaded') n++;
    });
  } catch {
    // Non-standard FontFaceSet
  }
  return n;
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

interface Paragraph {
  controller: JustifyController;
  job: LayoutJob;
  /** Lazy paragraphs far from the viewport wait for the IntersectionObserver. */
  deferInitialLayout: boolean;
}

interface Renderer {
  render(
    lines: LineLayout[],
    spaceWidth: number,
    targetWidth: number,
    tokens: TokenMetadata[],
    hostWordSpacing: number
  ): void;
  destroy(): void;
}

function createParagraph(el: HTMLElement, options: JustifyOptions | undefined): Paragraph {
  activeControllers.get(el)?.destroy();
  const mode = options?.mode ?? 'c-dom';
  const lazy = options?.lazy === true;
  const originalHTML = el.innerHTML;
  const originalTextAlign = el.style.textAlign;
  const measurer = getSharedMeasurer();

  let tokens: TokenMetadata[] = [];
  let currentRootProfile: StyleProfile | null = null;
  let prepared: PreparedParagraph | null = null;
  let renderer: Renderer | null = null;
  let lastLines: LineLayout[] = [];
  let lastWidth = -1;
  let targetWidth = -1;
  let hostWordSpacing = 0;
  let needsPrepare = true;
  let destroyed = false;
  // Lazy mode: whether the paragraph is near the viewport, and whether its layout went
  // out of date (resize, font load) while it was far away.
  let near = !lazy;
  let stale = false;
  const attemptedFontSpecs = new Set<string>();
  // Loaded FontFace count when the widths were last measured; a change means a WebFont
  // finished loading since then and the cached widths may be fallback-font metrics.
  let measuredFaceCount = -1;

  function triggerPendingWebFonts(rootProf: StyleProfile, tokenList: TokenMetadata[]): void {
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
            if (faces.length > 0) invalidateMeasurements();
          })
          .catch(() => {
            // Ignore network/font load errors and retain fallback metrics
          });
      }
    }
  }

  /** Phase 1 (reads only): extracts tokens on first use, re-samples styles afterwards. */
  function prepare(): void {
    if (destroyed || !needsPrepare) return;
    if (!currentRootProfile) {
      const extracted = extractInlineTokens(el);
      tokens = extracted.tokens;
      currentRootProfile = extracted.rootProfile;
    } else {
      const prevFamily = currentRootProfile.fontFamily;
      currentRootProfile = refreshTokenProfiles(el, tokens);
      if (currentRootProfile.fontFamily !== prevFamily) {
        attemptedFontSpecs.clear();
      }
    }
    measuredFaceCount = loadedFaceCount();
    prepared = prepareStyledTokens(
      toStyledInputs(tokens),
      currentRootProfile,
      measurer,
      options
    );
    needsPrepare = false;
    triggerPendingWebFonts(currentRootProfile, tokens);
  }

  /** Phase 2 (reads only). */
  function measure(knownWidth: number | null): void {
    if (destroyed) return;
    targetWidth = knownWidth ?? getContentBoxWidth(el);
    hostWordSpacing = parseFloat(getComputedStyle(el).wordSpacing) || 0;
  }

  /** Phase 3: pure layout, then DOM writes. */
  function commit(): void {
    if (destroyed || !prepared) return;
    if (!renderer) {
      renderer =
        mode === 'single-dom'
          ? createSingleDomRenderer(el, originalHTML, originalTextAlign)
          : createCDomRenderer(el, originalHTML);
    }
    if (targetWidth <= 0) return;
    lastWidth = targetWidth;
    stale = false;
    lastLines = layoutParagraph(prepared, targetWidth, options);
    renderer.render(lastLines, prepared.spaceWidth, targetWidth, tokens, hostWordSpacing);
    options?.onLayout?.(lastLines);
  }

  const job: LayoutJob = { prepare, measure, commit };

  /** Lays out now unless the paragraph is lazy and far away; then it waits for the viewport. */
  function requestLayout(knownWidth: number | null): void {
    if (destroyed) return;
    if (!near) {
      stale = true;
      return;
    }
    scheduleLayout(job, knownWidth);
  }

  function invalidateMeasurements(): void {
    if (destroyed) return;
    needsPrepare = true;
    // Nothing on screen yet: the first layout will measure anyway
    if (!renderer && !near) return;
    requestLayout(null);
  }

  function relayout(): void {
    if (destroyed) return;
    runLayoutBatch([[job, null]]);
  }

  function reprepare(): void {
    if (destroyed) return;
    needsPrepare = true;
    runLayoutBatch([[job, null]]);
  }

  const observingResize =
    options?.observeResize !== false &&
    observeResize(el, (width) => {
      if (destroyed || !renderer) return;
      if (Math.abs(width - lastWidth) <= 0.5) return;
      requestLayout(width);
    });

  const observingIntersection =
    lazy &&
    observeIntersection(el, (isNear) => {
      if (destroyed) return;
      near = isNear;
      if (isNear && (!renderer || stale)) scheduleLayout(job, null);
    });
  // Without IntersectionObserver a lazy paragraph behaves like an eager one
  if (lazy && !observingIntersection) near = true;

  function onFontLoadingDone(): void {
    invalidateMeasurements();
  }

  // Safari fires `loading` but never `loadingdone` (and `check()` can report a face that is
  // still loading as ready), so also wait for `ready` after every `loading` event and
  // re-measure only when the set of loaded faces actually changed.
  function onFontLoading(): void {
    void document.fonts.ready.then(() => {
      if (loadedFaceCount() !== measuredFaceCount) invalidateMeasurements();
    });
  }

  if (typeof document !== 'undefined' && document.fonts) {
    if (typeof document.fonts.addEventListener === 'function') {
      document.fonts.addEventListener('loadingdone', onFontLoadingDone);
      document.fonts.addEventListener('loading', onFontLoading);
    }
    if (document.fonts.ready) {
      void document.fonts.ready.then(() => invalidateMeasurements());
    }
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    cancelLayout(job);
    if (observingResize) unobserveResize(el);
    if (observingIntersection) unobserveIntersection(el);
    if (
      typeof document !== 'undefined' &&
      document.fonts &&
      typeof document.fonts.removeEventListener === 'function'
    ) {
      document.fonts.removeEventListener('loadingdone', onFontLoadingDone);
      document.fonts.removeEventListener('loading', onFontLoading);
    }
    renderer?.destroy();
    if (activeControllers.get(el) === controller) {
      activeControllers.delete(el);
    }
  }

  const controller: JustifyController = {
    relayout,
    reprepare,
    getLastLayout: () => lastLines,
    getPrepared: () => {
      prepare();
      return prepared ?? { words: [], spaceWidth: 0, styleSignature: '' };
    },
    destroy,
  };
  activeControllers.set(el, controller);

  return {
    controller,
    job,
    deferInitialLayout: lazy && observingIntersection,
  };
}

/**
 * Applies Arabic Kashida paragraph justification to `el`.
 * Defaults to `C-DOM` dual-layer mode so selection, find-in-page, and
 * screen readers interact exclusively with clean, unmodified text.
 *
 * The paragraph's children are rebuilt from clones: event listeners and JS references
 * attached to the original inline elements do not carry over (attach them to `el` via
 * delegation instead). Calling `justify()` again on the same element destroys the
 * previous controller first.
 *
 * To justify many paragraphs, prefer `justifyAll()`: it lays them all out in one batch.
 */
export function justify(el: HTMLElement, options?: JustifyOptions): JustifyController {
  return justifyAll([el], options)[0]!;
}

/**
 * Justifies several paragraphs at once. All measuring and width reads happen before any
 * paragraph is rewritten, so the page is laid out once for the whole set instead of once
 * per paragraph. With `lazy: true`, only paragraphs near the viewport are laid out now.
 */
export function justifyAll(
  elements: Iterable<HTMLElement>,
  options?: JustifyOptions
): JustifyController[] {
  const paragraphs = Array.from(elements, (el) => createParagraph(el, options));
  // Lazy mode: decide from one batch of reads which paragraphs are already near the
  // viewport, so they are justified before the first paint instead of a frame later.
  const els = Array.from(elements);
  const batch: Array<[LayoutJob, number | null]> = [];
  paragraphs.forEach((p, i) => {
    if (!p.deferInitialLayout || isNearViewport(els[i]!.getBoundingClientRect())) {
      batch.push([p.job, null]);
    }
  });
  runLayoutBatch(batch);
  return paragraphs.map((p) => p.controller);
}
