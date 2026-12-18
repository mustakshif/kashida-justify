import { extractStyleProfile, type StyleProfile } from '../measure/measurer';
import { ATOMIC_PLACEHOLDER, BREAKABLE_SPACE_RE } from '../text/fragments';

export interface InlineAncestor {
  instanceId: number;
  tagName: string;
  /** All attributes except `id` and `data-kashida-*` */
  attributes: Array<{ name: string; value: string }>;
  /** Original `id`, re-applied only on the layer that owns element identity */
  id: string | null;
}

export interface AtomicInfo {
  /** Original element (cloned on every render) */
  node: Element;
  atomicId: number;
  /** Measured horizontal advance in px, margins included */
  width: number;
}

/** A contiguous piece of one word that lives under a single inline ancestor chain. */
export interface TokenFragment {
  /** Text, or ATOMIC_PLACEHOLDER for an atomic (text-less) inline element */
  text: string;
  ancestors: InlineAncestor[];
  profile: StyleProfile;
  atomic: AtomicInfo | null;
}

export interface TokenMetadata {
  /** Concatenated fragment texts: the word as one string */
  raw: string;
  fragments: TokenFragment[];
  /** Profile of the first text fragment (root profile if none) */
  profile: StyleProfile;
  /** `<br>` elements (by ancestor chain) that appear before this word */
  breaksBefore: InlineAncestor[][];
  /** `<br>` elements (by ancestor chain) that directly follow this word */
  breaksAfter: InlineAncestor[][];
  /**
   * Ancestors shared with the next word, where the renderer puts the space between them
   * (see appendMergedInlineItems). Unset when that space sits in the container itself.
   */
  spaceAncestors?: InlineAncestor[];
  /** Style of that space: inside `<b>` it is the bold space, wider than the container's */
  spaceProfile?: StyleProfile;
}

export interface RenderableItem {
  leaf: Node;
  ancestors: InlineAncestor[];
  /** Emit an inter-word space before this item */
  spaceBefore: boolean;
}

/**
 * Elements without text whose rendering matters; rendered as fixed-width atomics.
 * A whitespace-only element with no child elements (`<span> </span>`) is not atomic:
 * it is walked normally so its whitespace still separates words.
 */
function isTextless(el: Element): boolean {
  const text = el.textContent ?? '';
  if (text.trim() || el.querySelector('br')) return false;
  return text === '' || el.children.length > 0;
}

/**
 * Absolutely positioned or fixed elements take no room in the line (e.g. screen-reader-only
 * text such as `.sr-only`), so their text must not become words.
 */
function isOutOfFlow(cs: CSSStyleDeclaration): boolean {
  return cs.position === 'absolute' || cs.position === 'fixed';
}

function measureAtomicWidth(el: Element): number {
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || isOutOfFlow(cs)) return 0;
  const margins =
    (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
  const box =
    el instanceof HTMLElement ? el.offsetWidth : el.getBoundingClientRect().width;
  return Math.max(0, box + margins);
}

function sameChain(a: InlineAncestor[], b: InlineAncestor[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.instanceId !== b[i]!.instanceId) return false;
  }
  return true;
}

/**
 * Extracts word tokens from a host paragraph BEFORE its children are replaced.
 * A word is a maximal run of non-breakable-whitespace content, which may span several
 * inline elements (e.g. `<b>ال</b>كتاب`, `<a>…</a>،`). Each piece keeps its own inline
 * ancestor chain and live computed StyleProfile. NBSP stays inside words, `<br>` becomes
 * a forced break, and text-less inline elements (img, svg, icons) become atomic fragments.
 */
export function extractInlineTokens(root: HTMLElement): {
  text: string;
  tokens: TokenMetadata[];
  rootProfile: StyleProfile;
} {
  const rootProfile = extractStyleProfile(root);
  const profileByEl = new WeakMap<Element, StyleProfile>();
  profileByEl.set(root, rootProfile);

  function getProfile(el: HTMLElement): StyleProfile {
    let p = profileByEl.get(el);
    if (!p) {
      p = extractStyleProfile(el);
      profileByEl.set(el, p);
    }
    return p;
  }

  const tokens: TokenMetadata[] = [];
  let current: TokenFragment[] = [];
  let pendingBreaks: InlineAncestor[][] = [];
  let nextInstanceId = 1;
  let nextAtomicId = 1;
  const elByInstance = new Map<number, HTMLElement>();

  function finishWord(): void {
    if (current.length === 0) return;
    const firstText = current.find((f) => f.atomic === null);
    tokens.push({
      raw: current.map((f) => f.text).join(''),
      fragments: current,
      profile: firstText ? firstText.profile : rootProfile,
      breaksBefore: pendingBreaks,
      breaksAfter: [],
    });
    pendingBreaks = [];
    current = [];
  }

  function pushFragment(fragment: TokenFragment): void {
    const last = current[current.length - 1];
    if (
      last &&
      last.atomic === null &&
      fragment.atomic === null &&
      sameChain(last.ancestors, fragment.ancestors)
    ) {
      last.text += fragment.text;
      return;
    }
    current.push(fragment);
  }

  function pushBreak(ancestors: InlineAncestor[]): void {
    finishWord();
    const prev = tokens[tokens.length - 1];
    if (prev && pendingBreaks.length === 0) {
      prev.breaksAfter.push(ancestors);
    } else {
      pendingBreaks.push(ancestors);
    }
  }

  function describe(el: HTMLElement): InlineAncestor {
    const attrs: Array<{ name: string; value: string }> = [];
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i]!;
      if (attr.name !== 'id' && !attr.name.startsWith('data-kashida-')) {
        attrs.push({ name: attr.name, value: attr.value });
      }
    }
    return {
      instanceId: nextInstanceId++,
      tagName: el.tagName.toLowerCase(),
      attributes: attrs,
      id: el.getAttribute('id'),
    };
  }

  function walk(
    node: Node,
    ancestors: InlineAncestor[],
    styleEl: HTMLElement
  ): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const content = node.textContent ?? '';
      if (!content) return;
      const profile = getProfile(styleEl);
      const pieces = content.split(new RegExp(`(${BREAKABLE_SPACE_RE.source})`));
      for (const piece of pieces) {
        if (!piece) continue;
        if (BREAKABLE_SPACE_RE.test(piece)) {
          finishWord();
        } else {
          pushFragment({ text: piece, ancestors, profile, atomic: null });
        }
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') {
      pushBreak(ancestors);
      return;
    }
    if (tag === 'wbr') return;

    const cs = getComputedStyle(el);
    if (isTextless(el) || cs.display === 'none' || isOutOfFlow(cs)) {
      pushFragment({
        text: ATOMIC_PLACEHOLDER,
        ancestors,
        profile: getProfile(styleEl),
        atomic: { node: el, atomicId: nextAtomicId++, width: measureAtomicWidth(el) },
      });
      return;
    }

    const html = el as HTMLElement;
    const anc = describe(html);
    elByInstance.set(anc.instanceId, html);
    const nextAncestors = [...ancestors, anc];
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i]!, nextAncestors, html);
    }
  }

  for (let i = 0; i < root.childNodes.length; i++) {
    walk(root.childNodes[i]!, [], root);
  }
  finishWord();

  // Trailing <br>s with no following word stay attached to the last word.
  if (pendingBreaks.length > 0 && tokens.length > 0) {
    tokens[tokens.length - 1]!.breaksAfter.push(...pendingBreaks);
  }

  mergeZeroWidthGlue(tokens);

  for (let i = 0; i + 1 < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.breaksAfter.length > 0) continue;
    const shared = sharedAncestors(
      t.fragments[t.fragments.length - 1]!.ancestors,
      tokens[i + 1]!.fragments[0]!.ancestors
    );
    if (shared.length === 0) continue;
    t.spaceAncestors = shared;
    t.spaceProfile = getProfile(elByInstance.get(shared[shared.length - 1]!.instanceId)!);
  }

  return {
    text: tokens.map((t) => t.raw).join(' '),
    tokens,
    rootProfile,
  };
}

/** The leading ancestors two chains share (same element instances). */
function sharedAncestors(a: InlineAncestor[], b: InlineAncestor[]): InlineAncestor[] {
  let d = 0;
  while (d < a.length && d < b.length && a[d]!.instanceId === b[d]!.instanceId) d++;
  return a.slice(0, d);
}

/**
 * A "word" made only of zero-width atomics (e.g. `<a id="x"></a>`, hidden spans) must not
 * occupy its own slot with spaces around it: fold it into a neighbouring word.
 */
function mergeZeroWidthGlue(tokens: TokenMetadata[]): void {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const isGlue = t.fragments.every((f) => f.atomic !== null && f.atomic.width < 0.5);
    if (!isGlue || tokens.length === 1) continue;

    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    if (prev && prev.breaksAfter.length === 0 && t.breaksBefore.length === 0) {
      prev.fragments.push(...t.fragments);
      prev.raw += t.raw;
      prev.breaksAfter = t.breaksAfter;
    } else if (next && t.breaksAfter.length === 0 && next.breaksBefore.length === 0) {
      next.fragments.unshift(...t.fragments);
      next.raw = t.raw + next.raw;
      next.breaksBefore = t.breaksBefore;
    } else {
      continue;
    }
    tokens.splice(i, 1);
    i--;
  }
}

/**
 * Refreshes each fragment's computed StyleProfile (and atomic widths) from the live
 * rendered DOM inside `hostEl`, used by `reprepare()` after font / feature changes.
 */
export function refreshTokenProfiles(
  hostEl: HTMLElement,
  tokens: TokenMetadata[]
): StyleProfile {
  const rootProfile = extractStyleProfile(hostEl);
  const byAncId = new Map<number, StyleProfile>();
  const liveAncestors = new Map<string, Element>();
  const liveAtomics = new Map<string, Element>();
  for (const node of hostEl.querySelectorAll('[data-kashida-anc-id]')) {
    const id = node.getAttribute('data-kashida-anc-id');
    if (id !== null && !liveAncestors.has(id)) liveAncestors.set(id, node);
  }
  for (const node of hostEl.querySelectorAll('[data-kashida-atomic-id]')) {
    const id = node.getAttribute('data-kashida-atomic-id');
    if (id !== null && !liveAtomics.has(id)) liveAtomics.set(id, node);
  }

  function profileFor(ancestors: InlineAncestor[]): StyleProfile {
    if (ancestors.length === 0) return rootProfile;
    const deepest = ancestors[ancestors.length - 1]!;
    const key = String(deepest.instanceId);
    let cached = byAncId.get(deepest.instanceId);
    if (!cached) {
      const liveEl = liveAncestors.get(key) as HTMLElement | undefined;
      // Rendered lines carry their own word-spacing, which every element inside inherits:
      // read with the host's instead, or a gap probe in `<b>` takes in the line's compression
      // and each line's words get a style of their own
      cached = liveEl ? extractStyleProfile(liveEl, rootProfile.wordSpacing) : rootProfile;
      byAncId.set(deepest.instanceId, cached);
    }
    return cached;
  }

  for (const token of tokens) {
    for (const f of token.fragments) {
      f.profile = profileFor(f.ancestors);
      if (f.atomic) {
        const live = liveAtomics.get(String(f.atomic.atomicId));
        if (live) f.atomic.width = measureAtomicWidth(live);
      }
    }
    const firstText = token.fragments.find((f) => f.atomic === null);
    token.profile = firstText ? firstText.profile : rootProfile;
    if (token.spaceAncestors) token.spaceProfile = profileFor(token.spaceAncestors);
  }

  return rootProfile;
}

/**
 * Appends items into `target`, merging consecutive items that share the same original
 * inline ancestor instance (e.g. `<a href="...">الخطوط العربية</a>`) into a single
 * element instead of splitting per word. Spaces are emitted only where `spaceBefore` is set.
 */
export function appendMergedInlineItems(
  target: DocumentFragment | HTMLElement,
  items: RenderableItem[],
  options: { disablePointerEvents: boolean; keepIds: boolean }
): void {
  const openStack: Array<{ instanceId: number; el: HTMLElement }> = [];

  function currentTip(): DocumentFragment | HTMLElement {
    return openStack.length > 0 ? openStack[openStack.length - 1]!.el : target;
  }

  for (const item of items) {
    const desired = item.ancestors;

    let common = 0;
    while (
      common < openStack.length &&
      common < desired.length &&
      openStack[common]!.instanceId === desired[common]!.instanceId
    ) {
      common++;
    }

    while (openStack.length > common) {
      openStack.pop();
    }

    // Inter-word space goes inside the deepest shared ancestor (or the container root)
    if (item.spaceBefore) {
      currentTip().appendChild(document.createTextNode(' '));
    }

    for (let k = common; k < desired.length; k++) {
      const anc = desired[k]!;
      const el = document.createElement(anc.tagName);
      for (const attr of anc.attributes) {
        el.setAttribute(attr.name, attr.value);
      }
      if (options.keepIds && anc.id !== null) {
        el.setAttribute('id', anc.id);
      }
      el.setAttribute('data-kashida-anc-id', String(anc.instanceId));
      if (options.disablePointerEvents) {
        el.style.pointerEvents = 'none';
        if (anc.tagName === 'a') {
          el.setAttribute('tabindex', '-1');
        }
      }
      currentTip().appendChild(el);
      openStack.push({ instanceId: anc.instanceId, el });
    }

    currentTip().appendChild(item.leaf);
  }
}
