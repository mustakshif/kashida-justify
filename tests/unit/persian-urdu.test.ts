import { describe, expect, it } from 'vitest';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import { findBestKashidaSlot, injectTatweels } from '../../src/arabic/naskh-rules';
import { isTatweelIncompatibleFont, prepareParagraph } from '../../src/measure/providers';

const makeProfile = (fontFamily: string): StyleProfile => ({
  font: `20px ${fontFamily}`,
  fontSize: '20px',
  fontFamily,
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
  styleSignature: `20px ${fontFamily}|normal`,
  needsDomSandbox: false,
});

const uniformMeasurer: TextMeasurer = {
  measureBatch(strings) {
    return new Map(
      strings.map((s) => {
        if (s === 'ا ا') return [s, 14];
        if (s === 'ا') return [s, 5];
        const k = (s.match(/\u0640/g) ?? []).length;
        return [s, 40 + k * 3];
      })
    );
  },
  measureSpaceWidth: () => 4,
};

describe('Persian & Urdu joining and Naskh rules', () => {
  it('treats Persian/Urdu ژ (Zhe) as right-joining and never inserts Tatweel after it', () => {
    expect(findBestKashidaSlot('ژژژ')).toBeNull();
    expect(findBestKashidaSlot('ژرف')).toBeNull();

    const japan = findBestKashidaSlot('ژاپن');
    expect(japan).not.toBeNull();
    const stretched = injectTatweels('ژاپن', japan!.insertAt, 1);
    expect(stretched).not.toContain('ژ\u0640');
    expect(stretched).toBe('ژاپ\u0640ن');
  });

  it('scores Persian words with Keheh (ک), Gaf (گ), Peh (پ), and Farsi Yeh (ی) properly', () => {
    for (const [word, expected, tier] of [
      ['پاک', 'پـاک', 3],
      ['ملک', 'ملـک', 1],
      ['تاریخی', 'تاریخـی', 1],
      ['ایرانی', 'ایرانـی', 2],
      ['چند', 'چنـد', 2],
      ['کلمه', 'کلمـه', 1],
      ['پنجاب', 'پنجـاب', 2],
    ] as const) {
      const slot = findBestKashidaSlot(word);
      expect(slot, word).not.toBeNull();
      expect(slot!.tier, word).toBe(tier);
      expect(injectTatweels(word, slot!.insertAt, 1), word).toBe(expected);
    }
    // Short 3-letter Persian word ending in Farsi Yeh stays at tier 3
    expect(findBestKashidaSlot('ولی')?.tier).toBe(3);
  });

  it('handles Persian ZWNJ (نیم‌فاصله) by skipping می‌/نمی‌ prefixes and stretching the stem', () => {
    const mikhaham = findBestKashidaSlot('می\u200Cخواهم');
    expect(mikhaham).not.toBeNull();
    const stretched1 = injectTatweels('می\u200Cخواهم', mikhaham!.insertAt, 1);
    expect(stretched1).not.toContain('م\u0640ی');
    expect(stretched1).toBe('می\u200Cخواه\u0640م');

    const nemidanam = findBestKashidaSlot('نمی\u200Cدانم');
    expect(nemidanam).not.toBeNull();
    const stretched2 = injectTatweels('نمی\u200Cدانم', nemidanam!.insertAt, 1);
    expect(stretched2).not.toContain('نم\u0640ی');
    expect(stretched2).toBe('نمی\u200Cدان\u0640م');

    const ketabha = findBestKashidaSlot('کتاب\u200Cها');
    expect(ketabha).not.toBeNull();
    expect(injectTatweels('کتاب\u200Cها', ketabha!.insertAt, 1)).toBe('کت\u0640اب\u200Cها');

    const matnza = findBestKashidaSlot('متن\u200Cزا');
    expect(matnza).not.toBeNull();
    expect(injectTatweels('متن\u200Cزا', matnza!.insertAt, 1)).toBe('مت\u0640ن\u200Cزا');
  });

  it('supports Urdu letters (ٹ، ڈ، ڑ، ں، ھ، ہ، ے)', () => {
    for (const [word, expected] of [
      ['پاکستان', 'پاکسـتان'],
      ['نامہ', 'نامـہ'],
      ['لکھنا', 'لکھنـا'],
      ['بھارت', 'بھـارت'],
      ['تھے', 'تھـے'],
    ] as const) {
      const slot = findBestKashidaSlot(word);
      expect(slot, word).not.toBeNull();
      expect(injectTatweels(word, slot!.insertAt, 1), word).toBe(expected);
    }
    // Plain 2-letter Urdu postpositions stay unstretched; Seen-opened سے keeps tier 2
    expect(findBestKashidaSlot('کے')).toBeNull();
    expect(findBestKashidaSlot('نے')).toBeNull();
    expect(findBestKashidaSlot('سے')?.tier).toBe(2);
    // ڑ and ڈ are right-joining (never stretched after)
    expect(findBestKashidaSlot('بڑا')).toBeNull();
    expect(findBestKashidaSlot('ڈور')).toBeNull();
    const doctor = findBestKashidaSlot('ڈاکٹر');
    expect(doctor).not.toBeNull();
    expect(injectTatweels('ڈاکٹر', doctor!.insertAt, 1)).toBe('ڈاکـٹر');
  });
});

describe('Tatweel-incompatible font safety guard', () => {
  it('detects Nastaliq / Shekasteh and toothless-Sin Ruqʿah font families', () => {
    expect(isTatweelIncompatibleFont('"Noto Nastaliq Urdu", serif')).toBe(true);
    expect(isTatweelIncompatibleFont('IranNastaliq')).toBe(true);
    expect(isTatweelIncompatibleFont("'Jameel Noori Nastaleeq', sans-serif")).toBe(true);
    expect(isTatweelIncompatibleFont('"Fajer Noori Nastalique", serif')).toBe(true);
    expect(isTatweelIncompatibleFont('"Gulzar", serif')).toBe(true);
    expect(isTatweelIncompatibleFont('"KJ gulzar", "Geeza Pro", serif')).toBe(true);
    expect(isTatweelIncompatibleFont('"Farisi", "Geeza Pro", sans-serif')).toBe(true);
    expect(isTatweelIncompatibleFont('"Urdu Typesetting", serif')).toBe(true);
    expect(isTatweelIncompatibleFont('"Waseem", "Geeza Pro", sans-serif')).toBe(true);
    expect(isTatweelIncompatibleFont('"KJ rakkas", "Geeza Pro", sans-serif')).toBe(true);
    expect(isTatweelIncompatibleFont('Amiri, "Noto Naskh Arabic", serif')).toBe(false);
    expect(isTatweelIncompatibleFont('Vazirmatn, sans-serif')).toBe(false);
  });

  it('skips U+0640 Tatweel candidates for Nastaliq fonts while keeping Naskh fonts active', () => {
    const nastaliq = prepareParagraph(
      'پاکستان نامہ پنجاب',
      makeProfile('"Noto Nastaliq Urdu", serif'),
      uniformMeasurer
    );
    for (const w of nastaliq.words) {
      expect(w.options, w.raw).toEqual([]);
    }

    const naskh = prepareParagraph(
      'پاکستان نامہ پنجاب',
      makeProfile('"Noto Naskh Arabic", serif'),
      uniformMeasurer
    );
    for (const w of naskh.words) {
      expect(w.options.length, w.raw).toBeGreaterThan(0);
    }
  });
});
