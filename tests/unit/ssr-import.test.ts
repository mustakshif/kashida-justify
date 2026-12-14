/// <reference types="vite/client" />
// Runs in plain Node (no jsdom): every public entry must import without touching
// window/document, so Next.js / Nuxt / Astro server builds never crash on it.
import { describe, expect, it } from 'vitest';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';

const ENTRIES = {
  index: () => import('../../src/index'),
  auto: () => import('../../src/auto'),
  element: () => import('../../src/element'),
};

// Built files are checked too when present (CI builds before testing)
const built = import.meta.glob('../../dist/{index,auto,element}.{js,cjs}');

const profile: StyleProfile = {
  font: '16px Amiri',
  fontSize: '16px',
  fontFamily: 'Amiri',
  fontWeight: '400',
  fontStyle: 'normal',
  fontStretch: 'normal',
  fontFeatureSettings: 'normal',
  fontVariationSettings: 'normal',
  fontVariantLigatures: 'normal',
  fontVariantAlternates: 'normal',
  fontKerning: 'auto',
  fontOpticalSizing: 'auto',
  textRendering: 'auto',
  letterSpacing: 'normal',
  wordSpacing: '0px',
  textTransform: 'none',
  styleSignature: 'ssr',
  needsDomSandbox: false,
};

describe('SSR import safety', () => {
  it('runs without a DOM', () => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');
  });

  for (const [name, load] of Object.entries(ENTRIES)) {
    it(`imports src/${name} without a DOM`, async () => {
      await expect(load()).resolves.toBeTypeOf('object');
    });
  }

  it.skipIf(Object.keys(built).length === 0)('imports the built dist entries without a DOM', async () => {
    for (const load of Object.values(built)) {
      await expect(load()).resolves.toBeTypeOf('object');
    }
  });

  it('lays out text with an injected measurer and no DOM', async () => {
    const { prepareParagraph, layoutParagraph } = await import('../../src/index');
    const measurer: TextMeasurer = {
      measureBatch: (strings) => new Map(strings.map((s) => [s, s.length * 8])),
      measureSpaceWidth: () => 4,
    };
    const prepared = prepareParagraph('تتميز الخطوط العربية بجمال اتصال حروفها', profile, measurer);
    const lines = layoutParagraph(prepared, 120);
    expect(lines.length).toBeGreaterThan(1);
  });

  it('autoJustify and defineKashidaText are no-ops without a DOM', async () => {
    const { autoJustify } = await import('../../src/auto');
    const { defineKashidaText } = await import('../../src/element');
    const handle = autoJustify();
    expect(handle.controllers.size).toBe(0);
    handle.stop();
    expect(() => defineKashidaText()).not.toThrow();
  });
});
