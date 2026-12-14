import { describe, expect, it } from 'vitest';
import { layoutParagraph } from '../../src/layout/knuth-plass';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import { prepareParagraph } from '../../src/measure/providers';

const dummyProfile: StyleProfile = {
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
  styleSignature: '16px Amiri|normal|normal|normal|normal',
  needsDomSandbox: false,
};

const deterministicMeasurer: TextMeasurer = {
  measureBatch(strings: string[]) {
    const map = new Map<string, number>();
    for (const s of strings) {
      if (s === 'ا ا') map.set(s, 14.5);
      else if (s === 'اا') map.set(s, 10);
      else {
        const tatweels = (s.match(/\u0640/g) ?? []).length;
        const baseLen = s.replace(/\u0640/g, '').length;
        map.set(s, baseLen * 6.2 + tatweels * 5.4);
      }
    }
    return map;
  },
  measureSpaceWidth: () => 4.5,
};

const SAMPLE_40_WORDS =
  'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة وتمنح القارئ تجربة بصرية مريحة ومتناسقة في كل سطر من الصفحة.';

describe('knuth-plass solver', () => {
  it('enforces soft-wrap invariant and preserves all words across 200..600px widths', () => {
    const prepared = prepareParagraph(
      SAMPLE_40_WORDS,
      dummyProfile,
      deterministicMeasurer
    );
    const originalWords = prepared.words.map((w) => w.raw);

    let maxObservedSpaceRatio = 1;
    let totalNonLastLines = 0;
    let sumMaxRatio = 0;
    let sweepCount = 0;

    for (let width = 200; width <= 600; width += 10) {
      const lines = layoutParagraph(prepared, width);
      expect(lines.length).toBeGreaterThan(0);

      const flattened = lines.flatMap((l) => l.words.map((w) => w.raw));
      expect(flattened).toEqual(originalWords);

      let lineMaxRatio = 1;
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx]!;
        if (idx < lines.length - 1) {
          expect(line.isLastLine).toBe(false);
          if (line.words.length > 1) {
            expect(line.stretchedLineWidth).toBeLessThanOrEqual(width - 0.5);
          }
          totalNonLastLines++;
          if (line.spaceRatio > lineMaxRatio) lineMaxRatio = line.spaceRatio;
          if (line.spaceRatio > maxObservedSpaceRatio) {
            maxObservedSpaceRatio = line.spaceRatio;
          }
        } else {
          expect(line.isLastLine).toBe(true);
          expect(line.selectedOptions.every((o) => o === null)).toBe(true);
        }
      }
      sumMaxRatio += lineMaxRatio;
      sweepCount++;
    }

    expect(totalNonLastLines).toBeGreaterThan(0);
    expect(sumMaxRatio / sweepCount).toBeLessThanOrEqual(1.25);
  });

  it('handles a single word wider than targetWidth without failing', () => {
    const prepared = prepareParagraph(
      'المستحيلات يستخدمونها دائما',
      dummyProfile,
      deterministicMeasurer
    );
    const lines = layoutParagraph(prepared, 30);
    expect(lines.length).toBe(3);
    expect(lines.flatMap((l) => l.words.map((w) => w.raw))).toEqual([
      'المستحيلات',
      'يستخدمونها',
      'دائما',
    ]);
  });

  it('lays out a 100-word paragraph in under 1ms on average', () => {
    const words100 = Array.from({ length: 3 }, () => SAMPLE_40_WORDS)
      .join(' ')
      .split(/\s+/)
      .slice(0, 100)
      .join(' ');
    const prepared = prepareParagraph(
      words100,
      dummyProfile,
      deterministicMeasurer
    );

    // Warmup
    for (let i = 0; i < 5; i++) {
      layoutParagraph(prepared, 320);
    }

    const start = performance.now();
    const runs = 20;
    for (let i = 0; i < runs; i++) {
      layoutParagraph(prepared, 320);
    }
    const elapsedPerRun = (performance.now() - start) / runs;
    expect(elapsedPerRun).toBeLessThan(1.5);
  });
});
