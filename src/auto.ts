import { parseDeclarativeOptions } from './declarative';
import { justifyAll } from './render/observer';
import type { JustifyController, JustifyOptions } from './types';

/** Elements `autoJustify()` picks up when no selector is given. */
export const DEFAULT_AUTO_SELECTOR = '[data-kashida]';

export interface AutoJustifyOptions extends JustifyOptions {
  /** Elements to justify, default `[data-kashida]`. */
  selector?: string;
  /** Where to look and watch, default `document`. */
  root?: ParentNode;
  /** Justify matching elements added later (comments, infinite scroll, HTMX swaps), default true. */
  observe?: boolean;
}

export interface AutoJustifyHandle {
  /** Controllers of the elements currently justified. */
  readonly controllers: ReadonlyMap<HTMLElement, JustifyController>;
  /** Stops watching and restores every element. */
  stop(): void;
}

/**
 * Per-element options from `data-kashida-*` attributes: `data-kashida-mode`,
 * `-max-width` (em), `-max-tatweels`, `-max-space-ratio`, `-min-space-ratio`, `-alternates`, `-max-alternates`,
 * `-lazy`. See `parseDeclarativeOptions`.
 */
export function readDataOptions(el: Element): JustifyOptions {
  return parseDeclarativeOptions((name) => el.getAttribute(`data-kashida-${name}`));
}

/**
 * Justifies every element matching `selector` (default `[data-kashida]`), each with its
 * `data-kashida-*` options over the shared ones, and keeps doing so for matching elements
 * added later. Lazy by default: only paragraphs near the viewport are laid out up front.
 * Waits for `DOMContentLoaded` when called while the document is still loading.
 */
export function autoJustify(options: AutoJustifyOptions = {}): AutoJustifyHandle {
  const { selector = DEFAULT_AUTO_SELECTOR, root, observe = true, ...shared } = options;
  const base: JustifyOptions = { lazy: true, ...shared };
  const controllers = new Map<HTMLElement, JustifyController>();
  let observer: MutationObserver | null = null;
  let stopped = false;
  let flushQueued = false;
  const pendingAdds = new Set<HTMLElement>();

  function isOurOutput(el: Element): boolean {
    // Clones inside a justified paragraph's layers are output, not new paragraphs
    return el.closest('[data-kashida-root]') !== null;
  }

  function justifyElements(els: Iterable<HTMLElement>): void {
    // One justifyAll batch per distinct option set (usually just one)
    const groups = new Map<string, { opts: JustifyOptions; els: HTMLElement[] }>();
    for (const el of els) {
      if (controllers.has(el) || !el.isConnected || isOurOutput(el)) continue;
      const opts = { ...base, ...readDataOptions(el) };
      const key = JSON.stringify(opts);
      const group = groups.get(key);
      if (group) group.els.push(el);
      else groups.set(key, { opts, els: [el] });
    }
    for (const { opts, els: group } of groups.values()) {
      const ctrls = justifyAll(group, opts);
      group.forEach((el, i) => controllers.set(el, ctrls[i]!));
    }
  }

  function flush(): void {
    flushQueued = false;
    if (stopped) return;
    for (const [el, ctrl] of controllers) {
      if (!el.isConnected) {
        ctrl.destroy();
        controllers.delete(el);
      }
    }
    const adds = Array.from(pendingAdds);
    pendingAdds.clear();
    justifyElements(adds);
  }

  function start(): void {
    if (stopped) return;
    const scope = root ?? document;
    justifyElements(scope.querySelectorAll<HTMLElement>(selector));
    if (!observe || typeof MutationObserver === 'undefined') return;
    observer = new MutationObserver((records) => {
      let removed = false;
      for (const r of records) {
        if (r.removedNodes.length > 0) removed = true;
        r.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement) || isOurOutput(node)) return;
          if (node.matches(selector)) pendingAdds.add(node);
          node.querySelectorAll<HTMLElement>(selector).forEach((el) => pendingAdds.add(el));
        });
      }
      if ((pendingAdds.size > 0 || removed) && !flushQueued) {
        flushQueued = true;
        queueMicrotask(flush);
      }
    });
    const target = scope instanceof Document ? scope.documentElement : (scope as Node);
    observer.observe(target, { childList: true, subtree: true });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }

  return {
    controllers,
    stop() {
      if (stopped) return;
      stopped = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('DOMContentLoaded', start);
      }
      observer?.disconnect();
      for (const ctrl of controllers.values()) ctrl.destroy();
      controllers.clear();
    },
  };
}
