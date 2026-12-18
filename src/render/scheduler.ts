/**
 * Batches paragraph layout work so a page with many justified paragraphs reads layout
 * once per frame instead of once per paragraph.
 *
 * Every batch runs in three phases over all of its jobs:
 * 1. `prepare` — DOM reads only (token extraction, style profiles, text measurement);
 * 2. `measure` — reads the target width (skipped when a ResizeObserver already supplied it);
 * 3. `commit` — pure layout followed by DOM writes.
 * No phase-1 or phase-2 read ever follows a phase-3 write of the same batch, so the browser
 * lays the page out once for the whole batch rather than once per paragraph.
 */
export interface LayoutJob {
  prepare(): void;
  measure(knownWidth: number | null): void;
  commit(): void;
}

const pending = new Map<LayoutJob, number | null>();
let frameId = 0;

/** Queues `job` for the next animation frame; a width from a ResizeObserver entry skips the read. */
export function scheduleLayout(job: LayoutJob, knownWidth: number | null = null): void {
  const prev = pending.get(job);
  pending.set(job, knownWidth ?? prev ?? null);
  if (!frameId) {
    if (typeof requestAnimationFrame === 'function') {
      frameId = requestAnimationFrame(flushScheduled);
    } else {
      frameId = setTimeout(flushScheduled, 16) as unknown as number;
    }
  }
}

export function cancelLayout(job: LayoutJob): void {
  pending.delete(job);
}

function flushScheduled(): void {
  frameId = 0;
  const batch = Array.from(pending);
  pending.clear();
  runLayoutBatch(batch);
}

/** Runs every queued job now instead of in the next frame. */
function flushNow(): void {
  if (frameId) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameId);
    else clearTimeout(frameId);
  }
  flushScheduled();
}

interface BatchReadCache {
  styles: Map<Element, CSSStyleDeclaration>;
  rects: Map<Element, DOMRect>;
  viewportWidth: number | null;
}

let activeReadCache: BatchReadCache | null = null;

/** Runs `fn` with a synchronous style/geometry read cache; cleared in `finally` before writes. */
export function withBatchReadCache<T>(fn: () => T): T {
  if (activeReadCache) return fn();
  activeReadCache = {
    styles: new Map(),
    rects: new Map(),
    viewportWidth: null,
  };
  try {
    return fn();
  } finally {
    activeReadCache = null;
  }
}

export function getCachedComputedStyle(el: Element): CSSStyleDeclaration {
  if (!activeReadCache) return getComputedStyle(el);
  let cs = activeReadCache.styles.get(el);
  if (!cs) {
    cs = getComputedStyle(el);
    activeReadCache.styles.set(el, cs);
  }
  return cs;
}

export function getCachedRect(el: Element): DOMRect {
  if (!activeReadCache) return el.getBoundingClientRect();
  let rect = activeReadCache.rects.get(el);
  if (!rect) {
    rect = el.getBoundingClientRect();
    activeReadCache.rects.set(el, rect);
  }
  return rect;
}

export function getCachedViewportWidth(): number {
  if (!activeReadCache) {
    return document.documentElement.clientWidth || window.innerWidth;
  }
  if (activeReadCache.viewportWidth === null) {
    activeReadCache.viewportWidth =
      document.documentElement.clientWidth || window.innerWidth;
  }
  return activeReadCache.viewportWidth;
}

/** Runs the three phases over `batch` synchronously. */
export function runLayoutBatch(batch: Array<[LayoutJob, number | null]>): void {
  withBatchReadCache(() => {
    for (const [job] of batch) job.prepare();
    for (const [job, width] of batch) job.measure(width);
  });
  for (const [job] of batch) job.commit();
}

// One ResizeObserver and one IntersectionObserver shared by every paragraph.

type ResizeHandler = (contentWidth: number) => void;
type IntersectHandler = (isNear: boolean) => void;

const resizeHandlers = new Map<Element, ResizeHandler>();
const widthReaders = new WeakMap<Element, () => number>();
const intersectHandlers = new WeakMap<Element, IntersectHandler>();
let sharedResizeObserver: ResizeObserver | null = null;
let sharedIntersectionObserver: IntersectionObserver | null = null;

/** Paragraphs within one viewport height above or below the viewport count as near. */
export const LAZY_ROOT_MARGIN = '100% 0px';

/*
 * A ResizeObserver reports a new width after the frame's layout, so a relayout it starts
 * lands a frame late: for that frame the old lines paint rewrapped by the browser at the new
 * width, a flicker on every frame of a drag or window resize. Laying out inside its callback
 * instead changes heights that other observers may already have been told about (a
 * "ResizeObserver loop" error on many pages). So once a width changes, the widths are read
 * at the start of every frame, before the page lays out and paints, until they hold still:
 * only the first frame of a resize the observer alone saw paints late, and a window resize
 * (its event fires just before the frame callbacks) not even that one.
 */
const WATCH_IDLE_FRAMES = 12;
const lastWidths = new WeakMap<Element, number>();
let watchFramesLeft = 0;
let watchFrameId = 0;

function startWatching(): void {
  watchFramesLeft = WATCH_IDLE_FRAMES;
  if (!watchFrameId && typeof requestAnimationFrame === 'function') {
    watchFrameId = requestAnimationFrame(pollWidths);
    // The poll flushes whatever is queued; a frame of its own for the batch would lay out at
    // the width the observer saw, and the poll again at the newer one in the same frame
    if (frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
  }
}

function pollWidths(): void {
  watchFrameId = 0;
  let changed = false;
  withBatchReadCache(() => {
    // Reads first, all of them, then the handlers, which only queue layout jobs
    const read = Array.from(
      resizeHandlers.keys(),
      (el) => [el, widthReaders.get(el)?.() ?? 0] as const
    );
    for (const [el, width] of read) {
      const last = lastWidths.get(el);
      if (last !== undefined && Math.abs(width - last) <= 0.5) continue;
      lastWidths.set(el, width);
      if (last === undefined) continue;
      changed = true;
      resizeHandlers.get(el)?.(width);
    }
  });
  if (pending.size) flushNow();
  watchFramesLeft = changed ? WATCH_IDLE_FRAMES : watchFramesLeft - 1;
  if (watchFramesLeft > 0) watchFrameId = requestAnimationFrame(pollWidths);
}

export function observeResize(el: Element, handler: ResizeHandler, readWidth: () => number): boolean {
  if (typeof ResizeObserver === 'undefined') return false;
  if (!sharedResizeObserver) {
    sharedResizeObserver = new ResizeObserver((entries) => {
      let widthChanged = false;
      for (const entry of entries) {
        // contentRect is the untransformed content box without scrollbars
        const width = entry.contentRect.width;
        const last = lastWidths.get(entry.target);
        if (last !== undefined && Math.abs(width - last) > 0.5) widthChanged = true;
        lastWidths.set(entry.target, width);
        resizeHandlers.get(entry.target)?.(width);
      }
      if (widthChanged) startWatching();
    });
    if (typeof window !== 'undefined') window.addEventListener('resize', startWatching);
  }
  resizeHandlers.set(el, handler);
  widthReaders.set(el, readWidth);
  sharedResizeObserver.observe(el);
  return true;
}

export function unobserveResize(el: Element): void {
  resizeHandlers.delete(el);
  sharedResizeObserver?.unobserve(el);
}

/** Keeps the resize observer's recorded width in sync after an explicit `relayout()`. */
export function syncObservedWidth(el: Element, width: number): void {
  if (resizeHandlers.has(el)) lastWidths.set(el, width);
}

export function observeIntersection(el: Element, handler: IntersectHandler): boolean {
  if (typeof IntersectionObserver === 'undefined') return false;
  if (!sharedIntersectionObserver) {
    sharedIntersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          intersectHandlers.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: LAZY_ROOT_MARGIN }
    );
  }
  intersectHandlers.set(el, handler);
  sharedIntersectionObserver.observe(el);
  return true;
}

export function unobserveIntersection(el: Element): void {
  intersectHandlers.delete(el);
  sharedIntersectionObserver?.unobserve(el);
}

/** Same test as LAZY_ROOT_MARGIN, for deciding synchronously at mount time. */
export function isNearViewport(rect: DOMRect): boolean {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
  return rect.bottom >= -vh && rect.top <= vh * 2;
}
