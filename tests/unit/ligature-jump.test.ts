import { describe, expect, it, vi } from 'vitest';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import {
  LIGATURE_BREAK_PENALTY,
  isLigatureBreakJump,
  prepareParagraph,
} from '../../src/measure/providers';

const baseProfile: StyleProfile = {
  font: '20px Amiri',
  fontSize: '20px',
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
  styleSignature: '20px Amiri|normal',
  needsDomSandbox: false,
};

describe('isLigatureBreakJump', () => {
  it('flags a disproportionate first-step width jump', () => {
    // 20px em: min excess = 1.6px, ratio >= 1.5
    expect(isLigatureBreakJump(6.0, 2.5, 20)).toBe(true);
    expect(isLigatureBreakJump(3.5, 1.5, 20)).toBe(true);
  });

  it('ignores uniform Tatweel steps, including ultra-narrow Sakkal Majalla steps', () => {
    expect(isLigatureBreakJump(3.6, 3.6, 20)).toBe(false);
    expect(isLigatureBreakJump(0.99, 0.99, 27)).toBe(false);
    expect(isLigatureBreakJump(0.98, 0.99, 27)).toBe(false);
  });

  it('ignores small GPOS kerning wiggles below the em threshold', () => {
    // excess = 0.81px at 27px (< 2.16px)
    expect(isLigatureBreakJump(1.8, 0.99, 27)).toBe(false);
  });
});

describe('runtime ligature-jump fallback & demotion', () => {
  it('switches to the second slot when the primary slot breaks a ligature', () => {
    // In `تصريف`, slot 1 is صـر (tier 2, after Sad); slot 2 is يـف (tier 1, before final Fa)
    // Use `بمحبة` where primary slot is بـة (before final ة) and fallback is مـح or حـب
    const measureBatch = vi.fn((strings: string[]) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, 14);
        else if (s === 'ا') map.set(s, 5);
        else if (s === 'بمحبة') map.set(s, 40);
        else if (s.includes('بـ')) {
          // Simulate primary slot `بـة` breaking a ligature: +7px on k=1, +3px per step after
          const k = (s.match(/ـ/g) ?? []).length;
          map.set(s, 40 + 4 + k * 3);
        } else {
          // Fallback slot stretches cleanly at +3px per step
          const k = (s.match(/ـ/g) ?? []).length;
          map.set(s, 40 + k * 3);
        }
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    const prepared = prepareParagraph('بمحبة', baseProfile, measurer);
    const firstOpt = prepared.words[0]!.options[0]!;
    expect(firstOpt.deltaWidth).toBeCloseTo(3, 5);
    expect(firstOpt.renderVisual('بمحبة')).not.toContain('بـة');
  });

  it('demotes a single-slot word by LIGATURE_BREAK_PENALTY when no clean fallback exists', () => {
    // `مصر` has only one eligible slot (`صـر`)
    const measureBatch = vi.fn((strings: string[]) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, 14);
        else if (s === 'ا') map.set(s, 5);
        else if (s === 'مصر') map.set(s, 30);
        else if (s === 'تستخدم') map.set(s, 50);
        else if (s.startsWith('مص')) {
          const k = (s.match(/ـ/g) ?? []).length;
          map.set(s, 30 + 5 + k * 3); // +8 on k=1, +3 on k=2
        } else {
          const k = (s.match(/ـ/g) ?? []).length;
          map.set(s, 50 + k * 3);
        }
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    const prepared = prepareParagraph('مصر تستخدم', baseProfile, measurer);
    const misrFirst = prepared.words[0]!.options[0]!;
    const cleanFirst = prepared.words[1]!.options[0]!;
    expect(misrFirst.penalty).toBeGreaterThan(cleanFirst.penalty + LIGATURE_BREAK_PENALTY - 1);
  });

  it('does not trigger a fallback batch when no ligature break is detected', () => {
    const measureBatch = vi.fn((strings: string[]) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, 14);
        else if (s === 'ا') map.set(s, 5);
        else {
          const k = (s.match(/ـ/g) ?? []).length;
          map.set(s, 40 + k * 3);
        }
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    prepareParagraph('تستخدم العربية الكشيدة', baseProfile, measurer);
    // 1 Canvas word batch + 1 DOM space probe batch = 2 calls total
    expect(measureBatch).toHaveBeenCalledTimes(2);
  });
});
