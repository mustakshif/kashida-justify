import { DECLARATIVE_OPTION_NAMES, parseDeclarativeOptions } from './declarative';
import { justify } from './render/observer';
import type { JustifyController, JustifyOptions } from './types';

/** Tag registered by importing this module. */
export const KASHIDA_TEXT_TAG = 'kashida-text';

// Lets the module load during SSR, where HTMLElement does not exist; nothing is defined there.
const ElementBase: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement;

/**
 * `<kashida-text>`: justifies its content without touching it. The light-DOM children stay
 * exactly as the page or a framework rendered them (so React, Vue, Svelte or Angular can keep
 * updating them); a justified copy is drawn in the element's shadow root and redrawn whenever
 * the children or the option attributes change.
 *
 * Attributes: `mode`, `max-width` (em), `max-tatweels`, `max-space-ratio`, `min-space-ratio`, `alternates`,
 * `max-alternates`, `lazy` — the same as the `data-kashida-*` ones of `autoJustify()`.
 * Inherited styles (font, colour, line height, direction) reach the copy; page rules that
 * target descendants such as `kashida-text a` do not cross the shadow boundary, so style the
 * text through the element itself or `kashida-text::part(text)`.
 */
export class KashidaTextElement extends ElementBase {
  static get observedAttributes(): string[] {
    return DECLARATIVE_OPTION_NAMES;
  }

  #host: HTMLElement | null = null;
  #controller: JustifyController | null = null;
  #observer: MutationObserver | null = null;
  #syncQueued = false;

  /** The live controller, or null while disconnected. */
  get controller(): JustifyController | null {
    return this.#controller;
  }

  #options(): JustifyOptions {
    return parseDeclarativeOptions((name) => this.getAttribute(name));
  }

  connectedCallback(): void {
    if (!this.#host) {
      const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = ':host { display: block; } [part="text"] { margin: 0; }';
      const host = document.createElement('div');
      host.setAttribute('part', 'text');
      shadow.replaceChildren(style, host);
      this.#host = host;
    }
    this.#sync();
    this.#observer = new MutationObserver(() => this.#queueSync());
    this.#observer.observe(this, { childList: true, characterData: true, subtree: true });
  }

  disconnectedCallback(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#controller?.destroy();
    this.#controller = null;
  }

  attributeChangedCallback(): void {
    // Options changed: keep the paragraph, re-run it with the new options
    this.#controller?.update(this.#options());
  }

  #queueSync(): void {
    if (this.#syncQueued) return;
    this.#syncQueued = true;
    queueMicrotask(() => {
      this.#syncQueued = false;
      if (this.isConnected) this.#sync();
    });
  }

  /** Copies the light-DOM content into the shadow host and justifies it afresh. */
  #sync(): void {
    const host = this.#host;
    if (!host) return;
    this.#controller?.destroy();
    host.innerHTML = this.innerHTML;
    this.#controller = justify(host, this.#options());
  }
}

/** Registers `<kashida-text>` (or `tagName`) unless already defined; no-op outside browsers. */
export function defineKashidaText(tagName: string = KASHIDA_TEXT_TAG): void {
  if (typeof customElements === 'undefined' || customElements.get(tagName)) return;
  customElements.define(tagName, class extends KashidaTextElement {});
}

defineKashidaText();

declare global {
  interface HTMLElementTagNameMap {
    'kashida-text': KashidaTextElement;
  }
}
