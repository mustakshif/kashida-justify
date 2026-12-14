import { extractStyleProfile, type StyleProfile } from '../measure/measurer';

export interface InlineAncestor {
  instanceId: number;
  tagName: string;
  attributes: Array<{ name: string; value: string }>;
}

export interface TokenMetadata {
  raw: string;
  ancestors: InlineAncestor[];
  profile: StyleProfile;
}

export interface RenderableItem {
  leaf: Node;
  ancestors: InlineAncestor[];
}

/**
 * Extracts word tokens, their inline ancestor chain (<a>, <strong>, <em>, <span>, etc.),
 * and each token's live computed StyleProfile from a host paragraph element BEFORE
 * its children are replaced.
 */
export function extractInlineTokens(root: HTMLElement): {
  text: string;
  tokens: TokenMetadata[];
  rootProfile: StyleProfile;
} {
  const tokens: TokenMetadata[] = [];
  const rootProfile = extractStyleProfile(root);
  const profileByEl = new WeakMap<HTMLElement, StyleProfile>();
  profileByEl.set(root, rootProfile);

  let nextInstanceId = 1;

  function getProfile(el: HTMLElement): StyleProfile {
    let p = profileByEl.get(el);
    if (!p) {
      p = extractStyleProfile(el);
      profileByEl.set(el, p);
    }
    return p;
  }

  function walk(
    node: Node,
    ancestors: InlineAncestor[],
    currentStyleEl: HTMLElement
  ): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const content = node.textContent ?? '';
      const parts = content.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return;
      const profile = getProfile(currentStyleEl);
      for (const part of parts) {
        tokens.push({ raw: part, ancestors, profile });
      }
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const attrs: Array<{ name: string; value: string }> = [];
      for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i]!;
        if (attr.name !== 'id' && !attr.name.startsWith('data-kashida-')) {
          attrs.push({ name: attr.name, value: attr.value });
        }
      }
      const instanceId = nextInstanceId++;
      const nextAncestors = [
        ...ancestors,
        {
          instanceId,
          tagName: el.tagName.toLowerCase(),
          attributes: attrs,
        },
      ];
      for (let i = 0; i < el.childNodes.length; i++) {
        walk(el.childNodes[i]!, nextAncestors, el);
      }
    }
  }

  for (let i = 0; i < root.childNodes.length; i++) {
    walk(root.childNodes[i]!, [], root);
  }

  return {
    text: tokens.map((t) => t.raw).join(' '),
    tokens,
    rootProfile,
  };
}

/**
 * Refreshes each token's computed StyleProfile from the live rendered DOM inside `hostEl`
 * (used during `reprepare()` after dynamic font-family / font-size / feature changes).
 */
export function refreshTokenProfiles(
  hostEl: HTMLElement,
  tokens: TokenMetadata[]
): StyleProfile {
  const rootProfile = extractStyleProfile(hostEl);
  const byLeafAncId = new Map<number, StyleProfile>();

  for (const token of tokens) {
    if (token.ancestors.length === 0) {
      token.profile = rootProfile;
      continue;
    }
    const deepest = token.ancestors[token.ancestors.length - 1]!;
    let cached = byLeafAncId.get(deepest.instanceId);
    if (!cached) {
      const liveEl = hostEl.querySelector<HTMLElement>(
        `[data-kashida-anc-id="${deepest.instanceId}"]`
      );
      cached = liveEl ? extractStyleProfile(liveEl) : rootProfile;
      byLeafAncId.set(deepest.instanceId, cached);
    }
    token.profile = cached;
  }

  return rootProfile;
}

/**
 * Appends a sequence of words into `target`, merging consecutive tokens that share
 * the same original inline ancestor element instance (e.g. `<a href="...">الخطوط العربية</a>`)
 * into a single continuous element instead of splitting per word.
 */
export function appendMergedInlineItems(
  target: DocumentFragment | HTMLElement,
  items: RenderableItem[],
  options: { disablePointerEvents: boolean }
): void {
  const openStack: Array<{ instanceId: number; el: HTMLElement }> = [];

  function currentTip(): DocumentFragment | HTMLElement {
    return openStack.length > 0
      ? openStack[openStack.length - 1]!.el
      : target;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const desired = item.ancestors;

    // Find longest common ancestor prefix
    let common = 0;
    while (
      common < openStack.length &&
      common < desired.length &&
      openStack[common]!.instanceId === desired[common]!.instanceId
    ) {
      common++;
    }

    // Pop unshared ancestors before inserting the inter-word space
    while (openStack.length > common) {
      openStack.pop();
    }

    // Insert inter-word space inside the deepest shared ancestor (or container root)
    if (i > 0) {
      currentTip().appendChild(document.createTextNode(' '));
    }

    // Open remaining desired ancestors
    for (let k = common; k < desired.length; k++) {
      const anc = desired[k]!;
      const el = document.createElement(anc.tagName);
      for (const attr of anc.attributes) {
        el.setAttribute(attr.name, attr.value);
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
