import type { JustifyOptions } from './types';

const NUMBER_OPTIONS: Array<[string, keyof JustifyOptions]> = [
  ['max-width', 'maxKashidaWidth'],
  ['max-tatweels', 'maxTatweelsPerWord'],
  ['max-space-ratio', 'maxGentleSpaceRatio'],
  ['min-space-ratio', 'minSpaceRatio'],
  ['max-alternates', 'maxAlternatesPerLine'],
];

/** Option names read by `parseDeclarativeOptions` (without any attribute prefix). */
export const DECLARATIVE_OPTION_NAMES = [
  'mode',
  'stretch',
  'hanging',
  'alternates',
  'lazy',
  ...NUMBER_OPTIONS.map(([name]) => name),
];

/**
 * Justify options from markup attributes, shared by `data-kashida-*` and `<kashida-text>`:
 * `mode` (`c-dom` | `single-dom`), `stretch` (`compact` | `expansive`), `max-width` (em), `max-tatweels`, `max-space-ratio`,
 * `alternates` (comma- or space-separated OpenType tags), `max-alternates`,
 * `lazy` and `hanging` (`true` | `false`; an empty value counts as `true`). Invalid values are ignored.
 */
export function parseDeclarativeOptions(get: (name: string) => string | null): JustifyOptions {
  const opts: JustifyOptions = {};
  const mode = get('mode');
  if (mode === 'c-dom' || mode === 'single-dom') opts.mode = mode;
  const stretch = get('stretch');
  if (stretch === 'compact' || stretch === 'expansive') opts.stretchStyle = stretch;
  for (const [name, key] of NUMBER_OPTIONS) {
    const raw = get(name);
    if (raw === null || raw.trim() === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) (opts as Record<string, unknown>)[key] = n;
  }
  const alternates = get('alternates');
  if (alternates) {
    const tags = alternates.split(/[\s,]+/).filter(Boolean);
    if (tags.length > 0) opts.alternateFeatures = tags;
  }
  const hanging = get('hanging');
  if (hanging === '' || hanging === 'true') opts.hangingPunctuation = true;
  else if (hanging === 'false') opts.hangingPunctuation = false;
  const lazy = get('lazy');
  if (lazy === '' || lazy === 'true') opts.lazy = true;
  else if (lazy === 'false') opts.lazy = false;
  return opts;
}
