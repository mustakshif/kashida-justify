// IIFE entry for `<script src=".../auto.global.js" defer>`: everything in `global.ts`, plus an
// automatic `autoJustify()` run. Options come from the script tag itself:
// `data-selector` (default `[data-kashida]`), `data-observe="false"`, and the same
// `data-kashida-*` options as on paragraphs (they apply to every matched element, which can
// still override them with its own attributes).
import { autoJustify, readDataOptions } from './auto';

export * from './global';

const script = typeof document !== 'undefined' ? document.currentScript : null;
if (typeof document !== 'undefined' && script?.getAttribute('data-auto') !== 'false') {
  autoJustify({
    ...(script ? readDataOptions(script) : {}),
    selector: script?.getAttribute('data-selector') || undefined,
    observe: script?.getAttribute('data-observe') !== 'false',
  });
}
