import { describe, expect, it } from 'vitest';
import { parseClusters } from '../../src/arabic/joining';
import {
  findBestKashidaSlot,
  injectTatweels,
} from '../../src/arabic/naskh-rules';

describe('naskh-rules', () => {
  it('never splits mandatory Lam-Alef ligature', () => {
    expect(findBestKashidaSlot('فلا')).toBeNull();
    expect(findBestKashidaSlot('لا')).toBeNull();

    const kalimaat = findBestKashidaSlot('الكلمات');
    expect(kalimaat).not.toBeNull();
    const injectedKalimaat = injectTatweels('الكلمات', kalimaat!.insertAt, 1);
    expect(injectedKalimaat).not.toContain('ل\u0640ا');
    expect(injectedKalimaat).not.toContain('ال\u0640');

    const wasalat = findBestKashidaSlot('الوصلات');
    expect(wasalat).not.toBeNull();
    const injectedWasalat = injectTatweels('الوصلات', wasalat!.insertAt, 1);
    expect(injectedWasalat).not.toContain('ل\u0640ا');
    expect(injectedWasalat).not.toContain('ال\u0640');
  });

  it('skips plain 2-letter words for Tatweel while keeping Seen/Sad openers and 3-letter fallbacks', () => {
    for (const word of ['في', 'عن', 'بل', 'كل', 'من', 'إلى']) {
      expect(findBestKashidaSlot(word), word).toBeNull();
    }
    for (const word of ['كان', 'ففي', 'على', 'حتى']) {
      const slot = findBestKashidaSlot(word);
      expect(slot?.tier, word).toBe(3);
    }
    // Longer words ending in ي/ى and Seen/Sheen openers keep their high priority
    expect(findBestKashidaSlot('العالمي')?.tier).toBe(1);
    expect(findBestKashidaSlot('نسي')?.tier).toBe(1);

    const shuh = findBestKashidaSlot('شح');
    expect(shuh?.tier).toBe(2);
    expect(injectTatweels('شح', shuh!.insertAt, 1)).toBe('ش\u0640ح');
    // A short join into Raa/Zay still stays closed
    expect(findBestKashidaSlot('بر')).toBeNull();
  });

  it('returns null for words with no connected cursive pair', () => {
    expect(findBestKashidaSlot('دار')).toBeNull();
    expect(findBestKashidaSlot('ورد')).toBeNull();
    expect(findBestKashidaSlot('قرآن')).toBeNull();
    expect(findBestKashidaSlot('رأي')).toBeNull();
  });

  it('supports 2-letter cursive runs inside >=4-letter words as secondary/fallback slots', () => {
    const jadid = findBestKashidaSlot('جديد');
    expect(jadid).not.toBeNull();
    expect(injectTatweels('جديد', jadid!.insertAt, 1)).toBe('جدي\u0640د');

    const tarikh = findBestKashidaSlot('تاريخ');
    expect(tarikh).not.toBeNull();
    expect(injectTatweels('تاريخ', tarikh!.insertAt, 1)).toBe('تاري\u0640خ');

    const qanun = findBestKashidaSlot('قانون');
    expect(qanun).not.toBeNull();
    expect(injectTatweels('قانون', qanun!.insertAt, 1)).toBe('قان\u0640ون');

    const tawazun = findBestKashidaSlot('توازن');
    expect(tawazun).not.toBeNull();
    expect(injectTatweels('توازن', tawazun!.insertAt, 1)).toBe('ت\u0640وازن');
  });

  it('never inserts before an isolated final letter such as ن in إنسان', () => {
    const slot = findBestKashidaSlot('إنسان');
    expect(slot).not.toBeNull();
    expect(injectTatweels('إنسان', slot!.insertAt, 1)).toBe('إنس\u0640ان');
  });

  it('inserts tatweel after combining harakat on the preceding base letter', () => {
    const word1 = 'مُتَنَاغِمًا';
    const slot1 = findBestKashidaSlot(word1);
    expect(slot1).not.toBeNull();
    const clusters1 = parseClusters(word1);
    expect(clusters1.some((c) => c.end === slot1!.insertAt)).toBe(true);
    const out1 = injectTatweels(word1, slot1!.insertAt, 1);
    expect(out1).toMatch(/[\u064B-\u065F]\u0640/);

    const word2 = 'بِجَمَالِ';
    const slot2 = findBestKashidaSlot(word2);
    expect(slot2).not.toBeNull();
    const clusters2 = parseClusters(word2);
    expect(clusters2.some((c) => c.end === slot2!.insertAt)).toBe(true);
    expect(injectTatweels(word2, slot2!.insertAt, 1)).toBe('بِجَمَ\u0640الِ');
  });

  it('prioritizes P1 after Seen and skips leading ال even with punctuation', () => {
    const t1 = findBestKashidaSlot('تستخدم');
    expect(t1).not.toBeNull();
    expect(t1!.tier).toBe(1);
    expect(injectTatweels('تستخدم', t1!.insertAt, 1)).toBe('تس\u0640تخدم');

    const t2 = findBestKashidaSlot('السطر،');
    expect(t2).not.toBeNull();
    expect(t2!.tier).toBe(1);
    expect(injectTatweels('السطر،', t2!.insertAt, 1)).toBe('الس\u0640طر،');

    const t3 = findBestKashidaSlot('«السطر»');
    expect(t3).not.toBeNull();
    expect(t3!.tier).toBe(1);
    expect(injectTatweels('«السطر»', t3!.insertAt, 1)).toBe('«الس\u0640طر»');
  });

  it('prioritizes P1 before wide final letters such as ة', () => {
    const a1 = findBestKashidaSlot('العربية');
    expect(a1).not.toBeNull();
    expect(a1!.tier).toBe(1);
    expect(injectTatweels('العربية', a1!.insertAt, 1)).toBe('العربي\u0640ة');

    const a2 = findBestKashidaSlot('فائقة');
    expect(a2).not.toBeNull();
    expect(a2!.tier).toBe(1);
    expect(injectTatweels('فائقة', a2!.insertAt, 1)).toBe('فائق\u0640ة');
  });

  it('returns null for non-Arabic tokens', () => {
    expect(findBestKashidaSlot('hello')).toBeNull();
    expect(findBestKashidaSlot('2026')).toBeNull();
    expect(findBestKashidaSlot('...')).toBeNull();
  });

  it('never stretches inside or right after an article that carries proclitics', () => {
    // Article followed by a right-joining letter: the only joins are inside the prefix
    for (const word of ['بالدار', 'كالورد', 'للدار', 'فبالدار']) {
      expect(findBestKashidaSlot(word), word).toBeNull();
    }
    // Elsewhere the slot still falls after the article
    for (const [word, expected] of [
      ['بالكتاب', 'بالكتـاب'],
      ['وللكتاب', 'وللكتـاب'],
      ['كالعادة', 'كالعـادة'],
    ] as const) {
      const slot = findBestKashidaSlot(word)!;
      expect(injectTatweels(word, slot.insertAt, 1)).toBe(expected);
    }
    // Plain words starting with a proclitic letter are unaffected
    expect(injectTatweels('بيتهم', findBestKashidaSlot('بيتهم')!.insertAt, 1)).toBe('بيتهـم');
  });

  it('never opens the Lam-Heh of the name of Allah', () => {
    for (const word of ['الله', 'اللَّهِ', 'ٱللَّهِ', 'والله', 'بالله', 'فبالله', '«الله»', 'الله،', 'لله', 'ولله']) {
      expect(findBestKashidaSlot(word), word).toBeNull();
    }
    // Words that merely end in the name stretch elsewhere or not at all
    for (const [word, expected] of [
      ['عبدالله', 'عبـدالله'],
      ['تالله', 'تـالله'],
    ] as const) {
      const slot = findBestKashidaSlot(word)!;
      expect(injectTatweels(word, slot.insertAt, 1)).toBe(expected);
    }
    // Other words with a Lam-Lam-Heh or article-Lam-Heh sequence are unaffected
    for (const [word, expected] of [
      ['ظلله', 'ظللـه'],
      ['اللهب', 'اللهـب'],
      ['خلاله', 'خلالـه'],
    ] as const) {
      const slot = findBestKashidaSlot(word)!;
      expect(injectTatweels(word, slot.insertAt, 1)).toBe(expected);
    }
  });

  it('extends an author-written U+0640 Tatweel instead of opening a second slot', () => {
    for (const [word, expected] of [
      ['كــتاب', 'كـــتاب'],
      ['الكتــابة', 'الكتـــابة'],
    ] as const) {
      const slot = findBestKashidaSlot(word);
      expect(slot?.tier, word).toBe(1);
      expect(injectTatweels(word, slot!.insertAt, 1), word).toBe(expected);
    }
    // Standalone Tatweels not between joined letters do not count as a slot
    expect(findBestKashidaSlot('ـــ')).toBeNull();
  });

  it('offers a tier-3 fallback before Lam-Alef in >=4-letter words while keeping فلا/بلا closed', () => {
    for (const word of ['فلا', 'بلا']) {
      expect(findBestKashidaSlot(word), word).toBeNull();
    }
    for (const [word, expected] of [
      ['هلال', 'هـلال'],
      ['كلام', 'كـلام'],
      ['بلاد', 'بـلاد'],
      ['فلاح', 'فـلاح'],
    ] as const) {
      const slot = findBestKashidaSlot(word);
      expect(slot?.tier, word).toBe(3);
      expect(injectTatweels(word, slot!.insertAt, 1), word).toBe(expected);
    }
  });

  it('shifts before non-tooth + tooth + Raa/Zay without splitting tooth-to-tooth pairs', () => {
    for (const [word, expected] of [
      ['خبر', 'خـبر'],
      ['حبر', 'حـبر'],
      ['جبر', 'جـبر'],
      ['عبر', 'عـبر'],
      ['كبر', 'كـبر'],
      ['الأخيرة', 'الأخـيرة'],
    ] as const) {
      const slot = findBestKashidaSlot(word);
      expect(slot?.tier, word).toBe(2);
      expect(injectTatweels(word, slot!.insertAt, 1), word).toBe(expected);
    }
    // Consecutive teeth (بـي / نـي) must not be split
    expect(injectTatweels('كبير', findBestKashidaSlot('كبير')!.insertAt, 1)).toBe('كبيـر');
    expect(injectTatweels('منير', findBestKashidaSlot('منير')!.insertAt, 1)).toBe('منيـر');
  });
});
