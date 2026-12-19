import { justifyAll } from '../../src/render/observer';
import type { JustifyController, JustifyOptions } from '../../src/types';
import { CANDIDATE_SELECTOR, findCandidates, isCandidate, isHeading } from './candidates';
import { DEFAULT_ALTERNATE_FEATURES, type SiteSettings } from './settings';

export interface SiteJustifier {
  /** Paragraphs currently justified. */
  readonly count: number;
  /** Restores every paragraph and stops watching the page. */
  stop(): void;
}

/** How long to wait after the page changes before looking for new paragraphs. */
const SETTLE_MS = 120;
const HEADING_MAX_KASHIDA_WIDTH = 2.5;

/**
 * Justifies the qualifying paragraphs of `doc` (see candidates.ts), lazily so only those
 * near the viewport are laid out at once, and keeps taking over paragraphs the page adds
 * later (infinite scroll, client-side navigation).
 */
export function startSiteJustifier(doc: Document, settings: SiteSettings): SiteJustifier {
  const controllers = new Map<HTMLElement, JustifyController>();
  const options: JustifyOptions = {
    mode: settings.mode,
    stretchStyle: settings.stretchStyle,
    // Settings saved before this option existed lack it: on, as by default
    hangingPunctuation: settings.hangingPunctuation !== false,
    ...(settings.alternates ? { alternateFeatures: [...DEFAULT_ALTERNATE_FEATURES] } : {}),
    lazy: true,
  };
  const headingOptions: JustifyOptions = {
    ...options,
    maxKashidaWidth: HEADING_MAX_KASHIDA_WIDTH,
  };
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Set<Element>();

  function take(els: HTMLElement[]): void {
    const fresh = els.filter((el) => !controllers.has(el));
    if (fresh.length === 0) return;
    const headings: HTMLElement[] = [];
    const body: HTMLElement[] = [];
    for (const el of fresh) {
      if (isHeading(el)) headings.push(el);
      else body.push(el);
    }
    if (body.length > 0) {
      const ctrls = justifyAll(body, options);
      body.forEach((el, i) => controllers.set(el, ctrls[i]!));
    }
    if (headings.length > 0) {
      const ctrls = justifyAll(headings, headingOptions);
      headings.forEach((el, i) => controllers.set(el, ctrls[i]!));
    }
  }

  /** The justified paragraph `node` belongs to, if any: its changes are the library's own. */
  function justifiedHost(node: Node): HTMLElement | null {
    for (let n: Node | null = node; n; n = n.parentNode) {
      if (n instanceof HTMLElement && controllers.has(n)) return n;
    }
    return null;
  }

  function flush(): void {
    timer = null;
    if (stopped) return;
    // Paragraphs the page removed: nothing left to restore, so only forget them
    for (const [el, ctrl] of controllers) {
      if (!el.isConnected) {
        ctrl.destroy();
        controllers.delete(el);
      }
    }
    const found = new Set<HTMLElement>();
    for (const node of pending) {
      if (!node.isConnected) continue;
      for (const el of findCandidates(node, settings)) found.add(el);
      // Text added to an existing block can make that block a paragraph worth taking
      const block = node.parentElement?.closest<HTMLElement>(CANDIDATE_SELECTOR);
      if (block && isCandidate(block, settings)) found.add(block);
    }
    pending.clear();
    take([...found]);
  }

  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (justifiedHost(r.target)) continue;
      if (r.type === 'characterData') {
        if (r.target.parentElement) pending.add(r.target.parentElement);
        continue;
      }
      r.addedNodes.forEach((node) => {
        if (node instanceof Element) pending.add(node);
        else if (node.parentElement) pending.add(node.parentElement);
      });
      if (r.removedNodes.length > 0 && r.target instanceof Element) pending.add(r.target);
    }
    if (pending.size > 0 && timer === null) timer = setTimeout(flush, SETTLE_MS);
  });

  take(findCandidates(doc, settings));
  observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });

  return {
    get count() {
      return controllers.size;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      observer.disconnect();
      if (timer !== null) clearTimeout(timer);
      for (const ctrl of controllers.values()) ctrl.destroy();
      controllers.clear();
    },
  };
}
