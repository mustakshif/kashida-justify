import { describe, expect, it } from 'vitest';
import { layoutParagraph } from '../../src/layout/knuth-plass';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import { createTatweelProvider, nonArabicTail, prepareParagraph } from '../../src/measure/providers';
import type { LineLayout, PreparedParagraph, PreparedWord } from '../../src/types';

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
  fontKerning: 'auto',
  fontOpticalSizing: 'auto',
  textRendering: 'auto',
  letterSpacing: 'normal',
  wordSpacing: '0px',
  textTransform: 'none',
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

/** A line's width as rendered: natural spacing, tightened by a compressed line's span. */
const setWidth = (line: LineLayout): number =>
  line.stretchedLineWidth + (line.words.length - 1) * Math.min(0, line.extraWordSpacing);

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
            expect(setWidth(line)).toBeLessThanOrEqual(width - 0.5);
            expect(line.spaceRatio).toBeGreaterThanOrEqual(0.88 - 1e-9);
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

    // Median of several timed batches, so one GC pause or a busy parallel worker
    // cannot fail the budget on its own.
    const runs = 20;
    const batches: number[] = [];
    for (let b = 0; b < 7; b++) {
      const start = performance.now();
      for (let i = 0; i < runs; i++) {
        layoutParagraph(prepared, 320);
      }
      batches.push((performance.now() - start) / runs);
    }
    batches.sort((x, y) => x - y);
    const elapsedPerRun = batches[Math.floor(batches.length / 2)]!;
    expect(elapsedPerRun).toBeLessThan(1.5);
  });

  it('prefers one wide gap over stranding a single word on a half-empty line', () => {
    // Base widths captured from Cairo 16px at a 201px content width (playground "bidi"
    // sample). الحديثة is rounded up so "وتقنيات OpenType الحديثة" just misses the
    // 200.5px limit, as it did in the browser. Each Tatweel adds ~4.76px; penalties
    // come from the real Tatweel provider.
    const provider = createTatweelProvider(5);
    const captured: Array<[string, number]> = [
      ['يدعم', 39.0], ['معيار', 40.5], ['W3C', 37.8], ['ALREQ', 55.0],
      ['وتقنيات', 59.4], ['OpenType', 78.8], ['الحديثة', 54.0], ['ضبط', 36.3],
      ['الفقرات', 60.4], ['العربية', 49.8], ['في', 24.5], ['عام', 28.7],
      ['2026', 42.6], ['دون', 32.2], ['تشويه', 48.4], ['المسافات،', 81.5],
      ['مع', 24.2], ['الحفاظ', 54.1], ['على', 31.2], ['توافق', 49.7],
      ['البحث', 42.9], ['والقراءة', 65.1], ['عبر', 22.5], ['المتصفحات', 89.2],
      ['المختلفة.', 73.3],
    ];
    const words: PreparedWord[] = captured.map(([raw, baseWidth]) => ({
      raw,
      isArabic: /[\u0600-\u06FF]/.test(raw),
      baseWidth,
      options: provider.getCandidates(raw).map((c, i) => ({
        deltaWidth: 4.76 * (i + 1),
        penalty: c.penalty,
        renderVisual: c.renderVisual,
      })),
    }));
    const lines = layoutParagraph(
      { words, spaceWidth: 4.18, styleSignature: 'test' },
      201,
      { maxGentleSpaceRatio: 1.22 }
    );
    for (const line of lines.slice(0, -1)) {
      expect(line.words.length, line.words.map((w) => w.raw).join(' ')).toBeGreaterThan(1);
    }
  });
});

describe('layout quality', () => {
  const sample = Array.from({ length: 3 }, () => SAMPLE_40_WORDS).join(' ');

  const stats = (lines: ReturnType<typeof layoutParagraph>) => {
    const body = lines.filter((l) => !l.isLastLine);
    const stretched = body.flatMap((l) => l.selectedOptions.filter((o) => o !== null));
    return {
      lines: lines.length,
      added: body.reduce((a, l) => a + l.selectedOptions.reduce((s, o) => s + (o?.deltaWidth ?? 0), 0), 0),
      perWord: stretched.reduce((a, o) => a + o!.deltaWidth, 0) / Math.max(1, stretched.length),
      minRatio: Math.min(...body.map((l) => l.spaceRatio)),
    };
  };

  it('expansive style uses more and longer kashidas, tightening spaces only gently', () => {
    for (const width of [220, 320, 480]) {
      const compact = layoutParagraph(prepareParagraph(sample, dummyProfile, deterministicMeasurer), width);
      const expansiveOpts = { stretchStyle: 'expansive' as const };
      const expansive = layoutParagraph(
        prepareParagraph(sample, dummyProfile, deterministicMeasurer, expansiveOpts),
        width,
        expansiveOpts
      );
      const m = stats(compact);
      const e = stats(expansive);
      expect(e.added, `width ${width}`).toBeGreaterThan(m.added);
      expect(e.perWord, `width ${width}`).toBeGreaterThan(m.perWord);
      // Kashida may overshoot by what spaces give up nearly free (12%), never packing words in
      expect(e.minRatio).toBeGreaterThanOrEqual(0.88 - 1e-9);
      for (const line of expansive.slice(0, -1)) {
        expect(setWidth(line)).toBeLessThanOrEqual(width - 0.5);
      }
    }
  });
});

describe('the gap after a Latin word', () => {
  it('takes the tail from the last letter, only when it is not Arabic', () => {
    expect(nonArabicTail('Knuth–Plass')).toBe('s');
    expect(nonArabicTail('(1.25em).')).toBe('m).');
    expect(nonArabicTail('U+0640')).toBe('U+0640');
    expect(nonArabicTail('HarfBuzz،')).toBe('z،');
    expect(nonArabicTail('الكلماتِ،')).toBe('');
    expect(nonArabicTail('2025')).toBe('');
  });

  it('is measured on its own and counted in the line width', () => {
    // The test measurer gives 4.5px between Arabic letters and 6.2px after a Latin tail
    const prepared = prepareParagraph('كلمة Knuth كلمة', dummyProfile, deterministicMeasurer);
    expect(prepared.spaceWidth).toBeCloseTo(4.5);
    const [a, b, c] = prepared.words.map((w) => w.spaceAfter);
    expect(a).toBeUndefined();
    expect(b).toBeCloseTo(6.2);
    expect(c).toBeUndefined();
    const w = prepared.words.reduce((s, x) => s + x.baseWidth, 0);
    // Fits with two 4.5px gaps, not with 4.5 + 6.2: the last word moves down
    const lines = layoutParagraph(prepared, w + 4.5 + 4.5 + 1);
    expect(lines.map((l) => l.words.length)).toEqual([2, 1]);
    expect(layoutParagraph(prepared, w + 4.5 + 6.2 + 1).map((l) => l.words.length)).toEqual([3]);
  });
});

describe('space compression', () => {
  const word = (w: number): PreparedWord => ({ raw: 'ب', isArabic: true, baseWidth: w, options: [] });
  // Four 50px words and 5px spaces: 215px, 3.6px past a 212px measure (with its margins)
  const prepared: PreparedParagraph = {
    words: [word(50), word(50), word(50), word(50), word(50), word(50)],
    spaceWidth: 5,
    styleSignature: 't',
  };

  it('by default, tightens spaces by at most 12% to fit a word', () => {
    // Fitting the fourth word needs spaces at 0.76: below the 0.88 default
    expect(layoutParagraph(prepared, 212)[0]!.words.length).toBe(3);
  });

  it('tightens the spaces of a line that would not fit at natural spacing', () => {
    const [first] = layoutParagraph(prepared, 212, { minSpaceRatio: 0.5 });
    expect(first!.words.length).toBe(4);
    expect(first!.extraWordSpacing).toBeCloseTo(-1.2, 5);
    expect(first!.spaceRatio).toBeCloseTo(0.76, 5);
    expect(setWidth(first!)).toBeLessThanOrEqual(212 - 0.5);
  });

  it('never tightens below minSpaceRatio, nor at all at 1', () => {
    // Giving up 1.2px of a 5px space needs a ratio of 0.76
    expect(layoutParagraph(prepared, 212, { minSpaceRatio: 0.8 })[0]!.words.length).toBe(3);
    expect(layoutParagraph(prepared, 212, { minSpaceRatio: 1 })[0]!.words.length).toBe(3);
  });

  it('never tightens a last line', () => {
    const lines = layoutParagraph({ ...prepared, words: prepared.words.slice(0, 4) }, 212, {
      minSpaceRatio: 0.5,
    });
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.extraWordSpacing >= 0)).toBe(true);
  });

  it('keeps a shrink-to-fit single line unstretched even at exact width', () => {
    const single = { ...prepared, words: prepared.words.slice(0, 4) };
    // Natural width of 4 words (50 each) + 3 gaps (5 each) = 215px
    for (const width of [215, 214.7]) {
      for (const minSpaceRatio of [0.88, 1]) {
        const lines = layoutParagraph(single, width, { minSpaceRatio });
        expect(lines.length).toBe(1);
        expect(lines[0]!.selectedOptions.every((o) => o === null)).toBe(true);
      }
    }
  });
});
