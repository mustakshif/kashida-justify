<div align="center">
  <a href="https://mustakshif.github.io/kashida-justify/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mustakshif/kashida-justify/main/site/public/favicon-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/mustakshif/kashida-justify/main/site/public/logo.svg" />
      <img src="https://raw.githubusercontent.com/mustakshif/kashida-justify/main/site/public/logo.svg" alt="kashida-justify logo" width="84" height="84" />
    </picture>
  </a>

  <h1>kashida-justify</h1>

  <p>
    <strong>Zero-dependency, DOM-clean Arabic Kashida justification for the web.</strong><br />
    Powered by a word-internal elastic Knuth–Plass line breaker and a dual-layer <code>C-DOM</code> renderer.
  </p>

  <p>
    <a href="https://mustakshif.github.io/kashida-justify/">Live Specimen</a> ·
    <a href="https://chromewebstore.google.com/detail/kashida-justify/ehpnnjojldbgamefcboeepfnlpobocjd">Chrome Web Store</a> ·
    <a href="#installation--usage">Installation</a> ·
    <a href="#options-reference-justifyoptions">Options</a> ·
    <a href="#browser-extension">Browser Extension</a>
  </p>
</div>

Modern browsers lack native `text-justify: kashida`, so `text-align: justify` on Arabic-script text (Arabic, Persian, and Urdu) only stretches inter-word spaces and leaves jarring white rivers. `kashida-justify` shifts line slack into orthographically valid intra-word cursive connections (`U+0640` Tatweel and optional OpenType alternates) while keeping selection, copy/paste, find-in-page, and screen readers untouched.

---

## Features

- **Global Knuth–Plass Line Breaking**: Optimizes line breaks across the entire paragraph with TeX-style fitness classes, adjacency demerits, and short-last-line demerits. Offers two stretch styles: `compact` for restrained, near-invisible prose justification, and `expansive` for visible, staggered calligraphic rhythm.
- **Orthographic Naskh Slot Rules**: Respects Arabic, Persian, and Urdu cursive joining rules (including `پ`, `چ`, `ژ`, `ک`, `گ`, `ی`, `ٹ`, `ڈ`, `ڑ`, `ھ`, `ہ`, `ے`), skips Persian ZWNJ (`U+200C`) prefixes (`می‌`, `نمی‌`) to stretch the stem, honors author-written `U+0640`, protects mandatory *Lam–Alef* (`لا`) ligatures, the name of Allah (`الله`), and leading `ال`, places `U+0640` strictly after combining diacritics (*Tashkeel*), and caps per-word elongation by `em` width (`maxKashidaWidth`) so narrow- and wide-Tatweel fonts stretch consistently.
- **DOM-Clean `C-DOM` Rendering**: Separates the visual layer (`aria-hidden="true"`, `inert`) from a transparent, pure-inline interactive layer (`color: transparent`, `margin-inline-end` spacers). Text selection, clipboard copy, `Ctrl+F`/`Cmd+F` search, screen-reader flow, and rich inline elements (`<a>`, `<strong>`, `<code>`, `<br>`, atomic nodes) remain intact. Automatically falls back to `single-dom` (with `copy`/`dragstart` Tatweel stripping) for `line-clamp` containers.
- **Clip-Aware Hanging Punctuation**: Optically hangs stops, commas, colons, and outer quotes/brackets past the measure edges (`hangingPunctuation: true` by default), clamped to the nearest clipping ancestor or viewport so nothing is clipped or triggers scrollbars.
- **Explicit OpenType Alternates**: Optionally pass `alternateFeatures` (e.g. `['jalt', 'cswh', 'salt']`) to test per-word calligraphic alternates balanced against Kashida via escalating per-line repeat penalties (or capped explicitly with `maxAlternatesPerLine`). Never sniffs or guesses unlisted font features.
- **Dual-Channel Text Measurement**: Uses an offscreen 2D Canvas fast path for standard styles and automatically switches to a `contain: layout style paint` DOM sandbox when OpenType features, variable axes, or cross-engine WebKit calibration require it.
- **Batched & Lazy Scheduling**: Shared `ResizeObserver` + `IntersectionObserver` (`lazy: true`), three-phase read/measure/commit batching, deferred interactive-layer updates during live resizes, and SSR-safe module imports.

---

## Installation & Usage

### 1. Zero-JS / CDN (`auto.global.js` + `data-kashida`)

Drop a single `<script>` tag and mark Arabic paragraphs with `data-kashida`:

```html
<script src="https://cdn.jsdelivr.net/npm/kashida-justify@0.2.13/dist/auto.global.js" defer></script>

<p dir="rtl" lang="ar" data-kashida>
  تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر…
</p>
```

Available `data-kashida-*` attributes:
- `data-kashida-mode`: `"c-dom"` | `"single-dom"`
- `data-kashida-stretch`: `"compact"` | `"expansive"`
- `data-kashida-hanging`: `"true"` | `"false"` (or empty attribute for `true`)
- `data-kashida-max-width`: number in `em` (e.g. `"1.5"`)
- `data-kashida-max-tatweels`: integer hard cap per word
- `data-kashida-max-space-ratio`: number (default `"1.22"`)
- `data-kashida-min-space-ratio`: number (default `"0.88"`)
- `data-kashida-alternates`: comma- or space-separated OpenType tags (e.g. `"jalt cswh"`)
- `data-kashida-max-alternates`: integer cap per line (default `"2"`, `"3"` in `expansive`)
- `data-kashida-lazy`: `"true"` | `"false"`

*(When imported via bundler, `import { autoJustify } from 'kashida-justify/auto'` exposes programmatic control over selector scanning and `MutationObserver` updates.)*

### 2. ESM / Bundler (`justify`, `justifyAll`)

```bash
npm install kashida-justify
# or
pnpm add kashida-justify
```

```ts
import { justify, justifyAll } from 'kashida-justify';

// Single paragraph (defaults to stretchStyle: 'compact' and hangingPunctuation: true)
const controller = justify(document.querySelector('p[dir="rtl"]')!);

// Update options dynamically, or clean up and restore original DOM
controller.update({ maxKashidaWidth: 1.5 });
// controller.destroy();

// Batch-justify all matching elements in a shared layout frame
const controllers = justifyAll('article p[dir="rtl"]', { lazy: true });
```

`justify` also implements `update(options)` on its returned `JustifyController`, making it directly usable as a **Svelte Action**:

```svelte
<p dir="rtl" use:justify={{ lazy: true }}>…</p>
```

### 3. Web Component (`kashida-justify/element`)

For React, Vue, Angular, Markdown/MDX, or any framework that owns its light-DOM children, `<kashida-text>` renders the justified output inside its Shadow DOM without mutating your framework's DOM tree:

```ts
import 'kashida-justify/element';
```

```html
<kashida-text dir="rtl" lang="ar" stretch="expansive" alternates="jalt cswh">
  تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر…
</kashida-text>
```

Supports the same declarative attributes without the `data-kashida-` prefix (`mode`, `stretch`, `hanging`, `max-width`, `max-tatweels`, `max-space-ratio`, `min-space-ratio`, `alternates`, `max-alternates`, `lazy`). Inherited typography properties (`font`, `color`, `line-height`, `direction`) cascade into the shadow root; style the inner container via `kashida-text::part(text)`.

### 4. Low-Level / Headless Primitives

For Canvas, SVG, PDF, or Node/Worker pipelines, the library exports SSR-safe headless primitives:

```ts
import {
  prepareParagraph,
  layoutParagraph,
  findBestKashidaSlot,
  injectTatweels,
} from 'kashida-justify';
```

---

## Options Reference (`JustifyOptions`)

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `mode` | `'c-dom' \| 'single-dom'` | `'c-dom'` | Two-layer DOM (`c-dom`) or lightweight single layer (`single-dom`). |
| `stretchStyle` | `'compact' \| 'expansive'` | `'compact'` | Restrained prose packing (`'compact'`) vs. ~13% per-line elongation budget for visible calligraphic rhythm (`'expansive'`). |
| `hangingPunctuation` | `boolean` | `true` | Clip-aware optical hanging punctuation at line edges. |
| `maxKashidaWidth` | `number` | `1.25` (`2` in `expansive`) | Maximum per-word elongation via `U+0640` in `em`. |
| `maxTatweelsPerWord` | `number` | derived (min 16, max 60) | Hard upper bound on `U+0640` characters generated per word. |
| `maxGentleSpaceRatio` | `number` | `1.22` | Space multiplier threshold before cubic badness penalties apply (only lines with nothing left to elongate widen their spaces). |
| `minSpaceRatio` | `number` | `0.88` | Narrowest an inter-word space may become. Up to 12% of each space is given up nearly free, so the kashida remainder tightens spaces instead of widening them. Lower values (e.g. `0.5`) also fit extra words by tighter spaces, for denser setting with less kashida; `1` disables compression. |
| `alternateFeatures` | `string \| string[]` | `undefined` | Explicit OpenType feature tags (e.g. `['jalt', 'cswh']`) to try per word. |
| `maxAlternatesPerLine` | `number` | `2` (`3` in `expansive`) | Maximum words per line allowed to use an `alternateFeatures` variant (balanced against Kashida via escalating per-line repeat penalties and adjacent-alternate separation). Pass `Infinity` to lift the cap. |
| `observeResize` | `boolean` | `true` | Attach shared `ResizeObserver` to re-layout on width changes. |
| `lazy` | `boolean` | `false` | Defer measurement/layout for paragraphs outside ±1 viewport height. |
| `onLayout` | `(lines: LineLayout[]) => void` | `undefined` | Callback invoked after each layout pass. |

### Choosing a `stretchStyle`

- **`compact` (default)** — Follows the restrained tradition of Arabic prose manuscripts and hot-metal book typesetting, where good justification stays unobtrusive. Lines pack naturally and kashida absorbs the remainder that would otherwise widen inter-word spaces, overshooting slightly so spaces tighten a little rather than open up. Use this for body copy, news, documentation, mixed bidi text, and any geometric sans-serif typeface (such as Cairo, IBM Plex Sans Arabic, or Noto Sans Arabic).
- **`expansive`** — Reserves ~13% of each line's measure for longer, staggered elongations (defaulting `maxKashidaWidth` to `2em` and penalizing adjacent stretched words), typically adding a few lines to the paragraph. Rather than mimicking standard prose books, it evokes the deliberate, slow-paced horizontal rhythm of Quranic calligraphy, rubricated epigraphs, and editorial display blocks. Reach for it on pull quotes, lead-ins, narrow multi-column layouts where tight packing causes jarring density swings, or specimen and cultural pages—paired with a calligraphic Naskh or Ruqʿah typeface (such as Amiri or Scheherazade New) and `alternateFeatures` (`jalt`/`cswh`) where the font provides them. Avoid it on flat geometric sans-serifs, where long horizontal bars visually split words in two.

---

## Browser Extension

Available on the [Chrome Web Store](https://chromewebstore.google.com/detail/kashida-justify/ehpnnjojldbgamefcboeepfnlpobocjd) (works on Chrome, Edge, and other Chromium browsers). Firefox support can be built and loaded locally from source.

The `extension/` directory provides a Manifest V3 browser extension for Chrome, Edge, and Firefox that lets users enable `kashida-justify` per origin on any Arabic website.

### Extension Features & Controls
- **Per-site opt-in toggle**: Enable or disable justification for the current site's origin.
- **Options in the popup**:
  - **Two layers (clean copy)** (`c-dom` vs. `single-dom`)
  - **Expansive stretch** (`expansive` vs. `compact`)
  - **Hanging punctuation**
  - **Also take over flush-right paragraphs** (`includeStart`, taking over `text-align: start/right` paragraphs in addition to `justify`)
- **Privacy-first permissions**: Uses `storage`, `scripting`, `activeTab`, and `optional_host_permissions` (`http://*/*`, `https://*/*`). Host permissions are requested only when you switch a site on (or optionally click **Allow on all sites** in the popup).

### Building & Loading Unpacked

```bash
pnpm install
pnpm build:extension
```

This generates two unpacked extension folders:
- **Chrome / Edge / Chromium**: Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension/dist/chrome`.
- **Firefox**: Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and select `extension/dist/firefox/manifest.json`.

---

## Notes & Caveats

- **Event listeners**: In `c-dom` mode, inline children (`<a>`, `<strong>`, etc.) are cloned into the interactive layer. Attach click or custom handlers to the host paragraph via event delegation rather than directly to child nodes before calling `justify()`.
- **External DOM mutations**: Call `controller.destroy()` before mutating a justified paragraph's DOM externally, or wrap dynamic framework-managed content in `<kashida-text>`.
- **Directionality**: Always ensure Arabic-script paragraphs carry `dir="rtl"` (or CSS `direction: rtl`).
- **Persian, Urdu & Sloped Scripts**: Persian and Urdu work best with Naskh or modern sans-serif fonts (e.g., Vazirmatn, Noto Naskh Arabic, Lateef, Scheherazade New). Sloped Nastaliq/Shekasteh fonts (e.g., Noto Nastaliq Urdu, Gulzar, Farisi, Urdu Typesetting) and toothless-*Sin* Ruqʿah fonts (Waseem, Rakkas) automatically skip horizontal `U+0640` Tatweels and fall back to word spacing—OpenType `alternateFeatures` (`jalt`/`swsh`) remain available when the font provides them.

---

## Development

```bash
pnpm install          # Install dependencies
pnpm site             # Start the interactive specimen site
pnpm dev              # Start the developer diagnostic playground
pnpm test             # Run Vitest unit tests
pnpm test:browser     # Run Playwright browser E2E tests (Chromium & WebKit)
pnpm build            # Type-check and build ESM, CJS, IIFE, and .d.ts bundles
pnpm check:package    # Validate package exports with publint and attw
pnpm build:extension  # Build Chrome & Firefox browser extensions
```

---

## Acknowledgements

`kashida-justify` is a clean-room implementation inspired by:

- [@chenglou/pretext](https://github.com/chenglou/pretext) — two-phase offscreen measurement and pure-arithmetic layout separation
- [aidenybai/fast-justify](https://github.com/aidenybai/fast-justify) & Knuth–Plass (1981) — bringing global Knuth–Plass paragraph breaking to the web
- [W3C ALREQ](https://www.w3.org/TR/alreq/) & Khaled Hosny / Alif Type (`raqim-kashida`) — Arabic Kashida justification principles and Naskh priority rules

---

## License

[MIT](./LICENSE)
