import { layoutParagraph, type HangRoom } from '../layout/knuth-plass';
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
  getCachedComputedStyle,
  getCachedRect,
  getCachedViewportWidth,
  isNearViewport,
  observeIntersection,
  observeResize,
  runLayoutBatch,
  scheduleLayout,
  syncObservedWidth,
  cancelLayout,
  unobserveIntersection,
  unobserveResize,
  type LayoutJob,
} from './scheduler';
import { earlyBreakLines, hangBox, sameRendering, type HangBox } from './lines';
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
  const rectWidth = getCachedRect(el).width;
  const borderBox =
    Math.abs(rectWidth - el.offsetWidth) < 1 ? rectWidth : el.offsetWidth;
  const cs = getCachedComputedStyle(el);
  const pl = parseFloat(cs.paddingLeft) || 0;
  const pr = parseFloat(cs.paddingRight) || 0;
  const bl = parseFloat(cs.borderLeftWidth) || 0;
  const br = parseFloat(cs.borderRightWidth) || 0;
  const scrollbar = Math.max(0, el.offsetWidth - el.clientWidth - bl - br);
  return Math.max(0, borderBox - pl - pr - bl - br - scrollbar);
}

/**
 * Whether `line-clamp` truncates the element. WebKit adds its ellipsis whenever the clamped
 * content holds a positioned box, which the C-DOM layers need, so clamped elements are
 * rendered single-DOM (copying still strips the tatweels).
 */
function isLineClamped(el: HTMLElement): boolean {
  const cs = getComputedStyle(el);
  const clamp =
    cs.getPropertyValue('-webkit-line-clamp') || cs.getPropertyValue('line-clamp');
  return clamp !== '' && clamp !== 'none';
}

function clipsOverflow(cs: CSSStyleDeclaration): boolean {
  if (cs.overflowX !== 'visible') return true; // hidden, clip, auto, scroll
  const contain = cs.contain;
  return /\b(paint|strict|content)\b/.test(contain);
}

/**
 * Room (px) between the element's content box and the nearest clip on each inline side:
 * its own padding when it clips overflow (e.g. `line-clamp`), any ancestor that clips or
 * scrolls, and the viewport. Hanging punctuation stays within it, so it is never cut off
 * and never adds a scrollbar.
 */
function readHangRoom(el: HTMLElement): HangRoom {
  const rect = getCachedRect(el);
  const cs = getCachedComputedStyle(el);
  const contentLeft =
    rect.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
  const contentRight =
    rect.right - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0);
  const viewportWidth = getCachedViewportWidth();
  let left = contentLeft;
  let right = viewportWidth - contentRight;
  for (let a: Element | null = el; a && a !== document.documentElement; ) {
    const acs = a === el ? cs : getCachedComputedStyle(a);
    if (a !== document.body && clipsOverflow(acs)) {
      const r = a === el ? rect : getCachedRect(a);
      const clipLeft = r.left + a.clientLeft;
      left = Math.min(left, contentLeft - clipLeft);
      right = Math.min(right, clipLeft + a.clientWidth - contentRight);
    }
    const parent: Element | null = a.parentElement;
    a = parent ?? ((a.getRootNode() as ShadowRoot).host || null);
  }
  left = Math.max(0, Math.floor(left));
  right = Math.max(0, Math.floor(right));
  return cs.direction === 'rtl' ? { start: right, end: left } : { start: left, end: right };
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
    spaceProfile: t.spaceProfile,
  }));
}

/** Live controllers by host element, so a second justify() call replaces the first. */
const activeControllers = new WeakMap<HTMLElement, JustifyController>();
/** Maps live controllers to their batchable layout jobs for `relayoutAll()`. */
const controllerJobs = new WeakMap<
  JustifyController,
  { job: LayoutJob; markFull: () => void; markResize: () => void }
>();

interface Paragraph {
  controller: JustifyController;
  job: LayoutJob;
  /** Lazy paragraphs far from the viewport wait for the IntersectionObserver. */
  deferInitialLayout: boolean;
  /** Marks a lazy paragraph laid out at mount as near, before the observer first reports. */
  markNear(): void;
}

interface Renderer {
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

function sameArray<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function createParagraph(el: HTMLElement, initialOptions: JustifyOptions | undefined): Paragraph {
  activeControllers.get(el)?.destroy();
  // Replaced by update(); `lazy` and `observeResize` stay as created
  let options: JustifyOptions | undefined = initialOptions;
  let mode = options?.mode ?? 'c-dom';
  const lazy = options?.lazy === true;
  const originalHTML = el.innerHTML;
  const measurer = getSharedMeasurer();

  let tokens: TokenMetadata[] = [];
  let currentRootProfile: StyleProfile | null = null;
  let prepared: PreparedParagraph | null = null;
  let renderer: Renderer | null = null;
  let lastLines: LineLayout[] = [];
  // What the DOM was last built from, so a resize that keeps the layout skips the rebuild
  let renderedFrom: {
    prepared: PreparedParagraph;
    hostWordSpacing: number;
    earlyBreaks: boolean[];
  } | null = null;
  let lastWidth = -1;
  let targetWidth = -1;
  let hostWordSpacing = 0;
  let hangRoom: HangRoom = { start: 0, end: 0 };
  let needsPrepare = true;
  // The pending layout comes from a width change alone (the interactive layer may wait), or
  // from anything else (fonts, options, an explicit call: both layers are rendered at once)
  let pendingResize = false;
  let pendingFull = false;
  // Sampled in prepare() before the renderer is created
  let lineClamped = false;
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
    // Without a renderer the DOM is the untouched original markup (first run, or after a
    // renderer was destroyed for a mode switch), so there are no data-kashida-anc-id
    // markers to refresh from: re-extract tokens and their live style profiles instead.
    if (!currentRootProfile || !renderer) {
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
    if (!renderer) lineClamped = isLineClamped(el);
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
    // Read live: a media query can change the host's word-spacing at a width alone
    hostWordSpacing = parseFloat(getCachedComputedStyle(el).wordSpacing) || 0;
    hangRoom = options?.hangingPunctuation === false ? { start: 0, end: 0 } : readHangRoom(el);
  }

  /** Phase 3: pure layout, then DOM writes. */
  function commit(): void {
    if (destroyed || !prepared) return;
    const hadRenderer = renderer !== null;
    if (!renderer) {
      renderer =
        mode === 'single-dom' || lineClamped
          ? createSingleDomRenderer(el, originalHTML)
          : createCDomRenderer(el, originalHTML);
    }
    if (targetWidth <= 0) return;
    lastWidth = targetWidth;
    syncObservedWidth(el, targetWidth);
    stale = false;
    const lines = layoutParagraph(prepared, targetWidth, options, hangRoom);
    const resizeOnly = hadRenderer && pendingResize && !pendingFull;
    pendingResize = pendingFull = false;
    const box = hangBox(lines);
    const earlyBreaks = earlyBreakLines(lines, prepared.spaceWidth, targetWidth, box);
    if (
      resizeOnly &&
      renderedFrom !== null &&
      renderedFrom.prepared === prepared &&
      renderedFrom.hostWordSpacing === hostWordSpacing &&
      sameArray(renderedFrom.earlyBreaks, earlyBreaks) &&
      sameRendering(lastLines, lines)
    ) {
      // Same words, stretch choices and hangs on every line: the browser's own justification
      // absorbs the new width, and only the early-break lines' padding depends on it
      renderer.repad(lines, prepared.spaceWidth, targetWidth, hostWordSpacing, earlyBreaks, box);
    } else {
      renderer.render(
        lines,
        prepared.spaceWidth,
        targetWidth,
        tokens,
        hostWordSpacing,
        resizeOnly,
        earlyBreaks,
        box
      );
      renderedFrom = { prepared, hostWordSpacing, earlyBreaks };
    }
    lastLines = lines;
    options?.onLayout?.(lastLines);
  }

  const job: LayoutJob = { prepare, measure, commit };

  /** Lays out now unless the paragraph is lazy and far away; then it waits for the viewport. */
  function requestLayout(knownWidth: number | null, resizeOnly = false): void {
    if (destroyed) return;
    if (resizeOnly) pendingResize = true;
    else pendingFull = true;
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
    pendingFull = true;
    runLayoutBatch([[job, null]]);
  }

  function reprepare(): void {
    if (destroyed) return;
    needsPrepare = true;
    pendingFull = true;
    runLayoutBatch([[job, null]]);
  }

  const observingResize =
    options?.observeResize !== false &&
    observeResize(el, (width) => {
      if (destroyed || !renderer) return;
      if (rootFontChanged()) {
        // Responsive font sizes (media queries, clamp()/vw) change the cached word widths,
        // sometimes without changing the width; the height change still reports here.
        needsPrepare = true;
        requestLayout(width);
        return;
      }
      if (Math.abs(width - lastWidth) <= 0.5) return;
      requestLayout(width, true);
    }, () => getContentBoxWidth(el));

  function rootFontChanged(): boolean {
    if (!currentRootProfile) return false;
    const cs = getCachedComputedStyle(el);
    return (
      `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` !==
      currentRootProfile.font
    );
  }

  const observingIntersection =
    lazy &&
    observeIntersection(el, (isNear) => {
      if (destroyed) return;
      near = isNear;
      if (isNear && (!renderer || stale)) {
        pendingFull = true;
        scheduleLayout(job, null);
      }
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
    controllerJobs.delete(controller);
    if (activeControllers.get(el) === controller) {
      activeControllers.delete(el);
    }
  }

  function update(next?: JustifyOptions): void {
    if (destroyed) return;
    options = { ...options, ...next };
    const nextMode = options.mode ?? 'c-dom';
    if (nextMode !== mode) {
      // Restore the original markup; the next commit builds the new renderer on it
      renderer?.destroy();
      renderer = null;
      mode = nextMode;
    }
    needsPrepare = true;
    pendingFull = true;
    if (!near) {
      stale = true;
      return;
    }
    runLayoutBatch([[job, null]]);
  }

  const controller: JustifyController = {
    relayout,
    reprepare,
    update,
    getLastLayout: () => lastLines,
    getPrepared: () => {
      prepare();
      return prepared ?? { words: [], spaceWidth: 0, styleSignature: '' };
    },
    destroy,
  };
  activeControllers.set(el, controller);
  controllerJobs.set(controller, {
    job,
    markFull: () => {
      if (!destroyed) pendingFull = true;
    },
    markResize: () => {
      if (!destroyed) pendingResize = true;
    },
  });

  return {
    controller,
    job,
    deferInitialLayout: lazy && observingIntersection,
    markNear: () => {
      near = true;
    },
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

function resolveTargets(
  targets: string | Iterable<HTMLElement>,
  root: ParentNode | undefined
): HTMLElement[] {
  if (typeof targets !== 'string') return Array.from(targets);
  const scope = root ?? (typeof document !== 'undefined' ? document : null);
  return scope ? Array.from(scope.querySelectorAll<HTMLElement>(targets)) : [];
}

/**
 * Synchronously re-runs layout and DOM commit for all `controllers` in a single batch,
 * reading all widths before any DOM writes so the page lays out once instead of once per paragraph.
 */
export function relayoutAll(
  controllers: Iterable<JustifyController>,
  relayoutOptions?: { resizeOnly?: boolean }
): void {
  const batch: Array<[LayoutJob, number | null]> = [];
  const resizeOnly = relayoutOptions?.resizeOnly === true;
  for (const c of controllers) {
    const entry = controllerJobs.get(c);
    if (!entry) continue;
    if (resizeOnly) entry.markResize();
    else entry.markFull();
    batch.push([entry.job, null]);
  }
  if (batch.length > 0) runLayoutBatch(batch);
}

/**
 * Justifies several paragraphs at once: a CSS selector (matched in `root`, by default the
 * document) or any iterable of elements. All measuring and width reads happen before any
 * paragraph is rewritten, so the page is laid out once for the whole set instead of once
 * per paragraph. With `lazy: true`, only paragraphs near the viewport are laid out now.
 */
export function justifyAll(
  targets: string | Iterable<HTMLElement>,
  options?: JustifyOptions,
  root?: ParentNode
): JustifyController[] {
  const els = resolveTargets(targets, root);
  const paragraphs = els.map((el) => createParagraph(el, options));
  // Lazy mode: decide from one batch of reads which paragraphs are already near the
  // viewport, so they are justified before the first paint instead of a frame later.
  const batch: Array<[LayoutJob, number | null]> = [];
  paragraphs.forEach((p, i) => {
    if (!p.deferInitialLayout) {
      batch.push([p.job, null]);
    } else if (isNearViewport(els[i]!.getBoundingClientRect())) {
      // Otherwise a resize before the IntersectionObserver's first report only marked it
      // stale, and it kept the old width until that report came
      p.markNear();
      batch.push([p.job, null]);
    }
  });
  runLayoutBatch(batch);
  return paragraphs.map((p) => p.controller);
}
