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

/** Runs the three phases over `batch` synchronously. */
export function runLayoutBatch(batch: Array<[LayoutJob, number | null]>): void {
  for (const [job] of batch) job.prepare();
  for (const [job, width] of batch) job.measure(width);
  for (const [job] of batch) job.commit();
}

// One ResizeObserver and one IntersectionObserver shared by every paragraph.

type ResizeHandler = (contentWidth: number) => void;
type IntersectHandler = (isNear: boolean) => void;

const resizeHandlers = new WeakMap<Element, ResizeHandler>();
const intersectHandlers = new WeakMap<Element, IntersectHandler>();
let sharedResizeObserver: ResizeObserver | null = null;
let sharedIntersectionObserver: IntersectionObserver | null = null;

/** Paragraphs within one viewport height above or below the viewport count as near. */
export const LAZY_ROOT_MARGIN = '100% 0px';

export function observeResize(el: Element, handler: ResizeHandler): boolean {
  if (typeof ResizeObserver === 'undefined') return false;
  if (!sharedResizeObserver) {
    sharedResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        // contentRect is the untransformed content box without scrollbars
        resizeHandlers.get(entry.target)?.(entry.contentRect.width);
      }
    });
  }
  resizeHandlers.set(el, handler);
  sharedResizeObserver.observe(el);
  return true;
}

export function unobserveResize(el: Element): void {
  resizeHandlers.delete(el);
  sharedResizeObserver?.unobserve(el);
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
