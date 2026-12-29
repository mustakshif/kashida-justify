import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

test('falls back to the DOM for a style whose Canvas widths disagree with the DOM', async ({
  page,
}) => {
  await page.goto('/');
  const measurerModule = `/@fs${process.cwd()}/src/measure/measurer.ts`;
  const result = await page.evaluate(async (modulePath) => {
    const { createBrowserMeasurer, extractStyleProfile } = await import(modulePath);
    const host = document.createElement('p');
    host.dir = 'rtl';
    host.style.font = '18px serif';
    document.body.appendChild(host);
    const words = ['تتميز', 'OpenType', 'العربية'];

    const dom = (w: string) => {
      const s = document.createElement('span');
      s.style.cssText = 'font: 18px serif; white-space: pre;';
      s.textContent = w;
      document.body.appendChild(s);
      const v = s.getBoundingClientRect().width;
      s.remove();
      return v;
    };

    // Honest Canvas: the fast path stays in use
    const honest = createBrowserMeasurer();
    const honestWidths = honest.measureBatch(words, extractStyleProfile(host));

    // Simulate WebKit's Canvas shaping gap on Latin text
    const proto = CanvasRenderingContext2D.prototype;
    const original = proto.measureText;
    proto.measureText = function (text: string) {
      const m = original.call(this, text);
      const width = /[A-Za-z]/.test(text) ? m.width - 2.4 : m.width;
      return { ...m, width } as TextMetrics;
    };
    try {
      const skewed = createBrowserMeasurer();
      const profile = extractStyleProfile(host);
      // An Arabic-only batch first: its verdict must not cover the Latin words that follow
      skewed.measureBatch(['الخطوط', 'بجمال'], profile);
      const skewedWidths = skewed.measureBatch(words, profile);
      return words.map((w) => [dom(w), honestWidths.get(w), skewedWidths.get(w)]);
    } finally {
      proto.measureText = original;
      host.remove();
    }
  }, measurerModule);

  for (const [dom, honest, skewed] of result) {
    expect(Math.abs(honest - dom)).toBeLessThan(0.3);
    expect(Math.abs(skewed - dom)).toBeLessThan(0.3);
  }
});

test('measures Canvas widths under the content language', async ({ page }) => {
  // Fonts can register ligatures only for a language system (BBC Reith Qalam: لم only with
  // lang="ar"); a language-less Canvas then over-measures words the calibration did not sample.
  await page.goto('/');
  const measurerModule = `/@fs${process.cwd()}/src/measure/measurer.ts`;
  const result = await page.evaluate(async (modulePath) => {
    const { createBrowserMeasurer, extractStyleProfile } = await import(modulePath);
    const wrapper = document.createElement('div');
    wrapper.lang = 'ar';
    const host = document.createElement('p');
    host.dir = 'rtl';
    host.style.font = '18px serif';
    wrapper.appendChild(host);
    document.body.appendChild(wrapper);
    // Eight calibration samples without the ligature, then words that have it
    const words = ['تتميز', 'الخطوط', 'بجمال', 'اتصال', 'حروفها', 'وانسيابها', 'على', 'السطر', 'لم', 'المسلحة'];
    const dom = (w: string) => {
      const s = document.createElement('span');
      s.style.cssText = 'font: 18px serif; white-space: pre;';
      s.textContent = w;
      host.appendChild(s);
      const v = s.getBoundingClientRect().width;
      s.remove();
      return v;
    };

    const proto = CanvasRenderingContext2D.prototype;
    const original = proto.measureText;
    const hasLang = 'lang' in proto;
    proto.measureText = function (text: string) {
      const m = original.call(this, text);
      const lang = (this as { lang?: string }).lang;
      const width = /لم/.test(text) && hasLang && lang !== 'ar' ? m.width + 7 : m.width;
      return { ...m, width } as TextMetrics;
    };
    try {
      const profile = extractStyleProfile(host);
      const widths = createBrowserMeasurer().measureBatch(words, profile);
      return { lang: profile.lang, rows: words.map((w) => [dom(w), widths.get(w)]) };
    } finally {
      proto.measureText = original;
      wrapper.remove();
    }
  }, measurerModule);

  expect(result.lang).toBe('ar');
  for (const [dom, measured] of result.rows) {
    expect(Math.abs(measured - dom)).toBeLessThan(0.3);
  }
});

test('catches a pair adjustment Canvas drops between a letter and attached punctuation', async ({
  page,
}) => {
  await page.goto('/');
  const measurerModule = `/@fs${process.cwd()}/src/measure/measurer.ts`;
  const result = await page.evaluate(async (modulePath) => {
    const { createBrowserMeasurer, extractStyleProfile } = await import(modulePath);
    const host = document.createElement('p');
    host.dir = 'rtl';
    host.style.font = '18px serif';
    document.body.appendChild(host);
    // Eight punctuated words come first, so a sample of whole words would miss «السطر،»
    const words = ['تعتمد،', 'فحسب،', 'الكلمات،', 'بعناية،', 'توازن،', 'الفقرة.', 'المصاحف،', 'الهامش،', 'السطر،'];
    const dom = (w: string) => {
      const s = document.createElement('span');
      s.style.cssText = 'font: 18px serif; white-space: pre;';
      s.textContent = w;
      document.body.appendChild(s);
      const v = s.getBoundingClientRect().width;
      s.remove();
      return v;
    };
    // Simulate Chromium Canvas dropping a font's ر + ، adjustment (Thmanyah Sans: 1.5px)
    const proto = CanvasRenderingContext2D.prototype;
    const original = proto.measureText;
    proto.measureText = function (text: string) {
      const m = original.call(this, text);
      return { ...m, width: /ر،/.test(text) ? m.width - 1.5 : m.width } as TextMetrics;
    };
    try {
      const widths = createBrowserMeasurer().measureBatch(words, extractStyleProfile(host));
      return words.map((w) => [w, dom(w), widths.get(w)] as const);
    } finally {
      proto.measureText = original;
      host.remove();
    }
  }, measurerModule);

  for (const [word, dom, measured] of result) {
    expect(Math.abs(measured! - dom), word).toBeLessThan(0.3);
  }
});

test('measures a mixed-direction word in the DOM sandbox at its own width', async ({ page }) => {
  await page.goto('/');
  const measurerModule = `/@fs${process.cwd()}/src/measure/measurer.ts`;
  const result = await page.evaluate(async (modulePath) => {
    const { createBrowserMeasurer, extractStyleProfile } = await import(modulePath);
    const host = document.createElement('p');
    host.dir = 'rtl';
    host.style.font = '18px sans-serif';
    document.body.appendChild(host);
    const dom = (w: string) => {
      const s = document.createElement('span');
      s.style.cssText = 'font: 18px sans-serif; white-space: pre;';
      s.textContent = w;
      document.body.appendChild(s);
      const v = s.getBoundingClientRect().width;
      s.remove();
      return v;
    };
    // Sandbox path: the batch sits in one RTL line, where unisolated neutrals at the edges
    // of «(1.25em).» join the Latin runs of its neighbours
    const profile = { ...extractStyleProfile(host), needsDomSandbox: true };
    const words = ['الدقيقةِ', 'لذا', 'OpenType', 'HarfBuzz،', '(1.25em).'];
    const widths = createBrowserMeasurer().measureBatch(words, profile);
    host.remove();
    return words.map((w) => [dom(w), widths.get(w)]);
  }, measurerModule);

  for (const [dom, measured] of result) expect(Math.abs(measured - dom)).toBeLessThan(0.3);
});

test('measures a word opening with punctuation as it renders between Arabic words', async ({
  page,
}) => {
  await page.goto('/');
  const measurerModule = `/@fs${process.cwd()}/src/measure/measurer.ts`;
  const result = await page.evaluate(async (modulePath) => {
    const { createBrowserMeasurer, extractStyleProfile } = await import(modulePath);
    await document.fonts.load('30px Amiri', 'ب(1a');
    const host = document.createElement('p');
    host.dir = 'rtl';
    host.lang = 'ar';
    host.style.font = '30px Amiri';
    document.body.appendChild(host);
    // In a paragraph the bracket takes the script of the Arabic word before it
    host.append('الدقيقةِ ');
    const word = document.createElement('span');
    word.textContent = '(1.25em).';
    host.append(word, ' لذا');
    const inContext = word.getBoundingClientRect().width;

    const measurer = createBrowserMeasurer();
    const measured = measurer.measureBatch(['(1.25em).', 'OpenType'], extractStyleProfile(host));
    host.remove();
    return { inContext, measured: measured.get('(1.25em).') as number };
  }, measurerModule);

  expect(result.measured).toBeGreaterThanOrEqual(result.inContext - 0.3);
});

test('measures Mirza space width accurately despite Alef-Alef kerning and keeps hanging lines aligned', async ({
  page,
}) => {
  await page.goto('/');
  const measurerModule = `/@fs${process.cwd()}/src/measure/measurer.ts`;
  const observerModule = `/@fs${process.cwd()}/src/render/observer.ts`;
  const result = await page.evaluate(
    async ({ measurerPath, observerPath }) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Mirza:wght@400;700&display=swap';
      await new Promise<void>((resolve) => {
        link.onload = () => resolve();
        link.onerror = () => resolve();
        document.head.appendChild(link);
      });
      // Google Fonts splits U+0020 and «»() into Mirza's Latin subset: load both ranges.
      await Promise.all([
        document.fonts.load('21px Mirza', 'الكشيدة'),
        document.fonts.load('21px Mirza', 'OpenType '),
      ]);

      const { createBrowserMeasurer, extractStyleProfile } = await import(measurerPath);
      const { justify } = await import(observerPath);

      const wrap = document.createElement('div');
      wrap.style.cssText = 'padding: 0 40px; width: max-content;';
      const p = document.createElement('p');
      p.dir = 'rtl';
      p.lang = 'ar';
      p.style.cssText =
        'width: 460px; font: 400 21px/2.1 Mirza, serif; margin: 0; text-align: justify;';
      p.textContent =
        '«ليستْ حافّةُ السطرِ مجرّدَ حدٍّ هندسيٍّ أصمَّ، بل هي ميزانٌ تُقاسُ به راحةُ العين»، هكذا أدركَ الخطّاطونَ الأوائلُ وهم يضبطونَ أواخرَ السطورِ على الورق. فعلاماتُ الترقيمِ الخفيفةُ (من فاصلةٍ، أو نقطةٍ، أو قوسٍ) تنسحبُ برفقٍ خارجَ الإطارِ كي تصطفَّ الحروفُ نفسُها على خطٍّ بصريٍّ مستقيم، بينما تتكفّلُ البدائلُ الخطّيةُ في خواتيمِ الكلماتِ بلمِّ شملِ السطرِ دونَ تكلُّفٍ أو ازدحام.';
      wrap.appendChild(p);
      document.body.prepend(wrap);

      const domW = (s: string) => {
        const span = document.createElement('span');
        span.style.cssText =
          'font: 400 21px/2.1 Mirza, serif; white-space: pre; unicode-bidi: isolate;';
        span.textContent = s;
        p.appendChild(span);
        const w = span.getBoundingClientRect().width;
        span.remove();
        return w;
      };
      const realGap = domW('قامتِ الكتابةُ') - domW('قامتِ') - domW('الكتابةُ');
      const measuredSpace = createBrowserMeasurer().measureSpaceWidth(extractStyleProfile(p));

      const ctrl = justify(p, {
        lazy: false,
        observeResize: false,
        stretchStyle: 'compact',
        hangingPunctuation: true,
      });
      const kpLayout = ctrl.getLastLayout();
      const visual = p.querySelector<HTMLElement>('[data-kashida-visual]')!;
      const walker = document.createTreeWalker(visual, NodeFilter.SHOW_TEXT);
      const nodes: Array<{ n: Text; s: number }> = [];
      let full = '';
      for (let n; (n = walker.nextNode() as Text | null); ) {
        nodes.push({ n, s: full.length });
        full += n.data;
      }
      const at = (o: number): [Text, number] => {
        let k = nodes.length - 1;
        while (k > 0 && nodes[k]!.s > o) k--;
        return [nodes[k]!.n, o - nodes[k]!.s];
      };
      const rendered: Array<{ words: string[]; left: number; right: number }> = [];
      let lastMid: number | null = null;
      for (const m of full.matchAll(/[^ ]+/g)) {
        const r = document.createRange();
        r.setStart(...at(m.index!));
        r.setEnd(...at(m.index! + m[0].length));
        const rect = r.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (lastMid === null || Math.abs(mid - lastMid) > 14) {
          rendered.push({ words: [], left: Infinity, right: -Infinity });
          lastMid = mid;
        }
        const line = rendered[rendered.length - 1]!;
        line.words.push(m[0]);
        line.left = Math.min(line.left, rect.left);
        line.right = Math.max(line.right, rect.right);
      }
      const box = p.getBoundingClientRect();
      const kpLines = kpLayout.map((line: any) =>
        line.words
          .map((w: any, i: number) => {
            const opt = line.selectedOptions[i];
            if (!opt) return w.raw;
            const v = opt.renderVisual(w.raw);
            return typeof v === 'string' ? v : (v.textContent ?? w.raw);
          })
          .join(' ')
      );
      const domLines = rendered.map((r) => r.words.join(' '));
      const starts = kpLayout.map((l: any, k: number) => ({
        hang: l.hangStart ?? 0,
        past: rendered[k] ? rendered[k]!.right - box.right : NaN,
      }));
      const ends = kpLayout
        .map((l: any, k: number) => ({
          isLast: l.isLastLine,
          hang: l.hangEnd ?? 0,
          past: rendered[k] ? box.left - rendered[k]!.left : NaN,
        }))
        .filter((e: any) => !e.isLast);

      ctrl.destroy();
      wrap.remove();
      return { realGap, measuredSpace, kpLines, domLines, starts, ends };
    },
    { measurerPath: measurerModule, observerPath: observerModule }
  );

  expect(Math.abs(result.measuredSpace - result.realGap)).toBeLessThan(0.15);
  expect(result.domLines).toEqual(result.kpLines);
  for (const s of result.starts) {
    expect(Math.abs(s.past - s.hang), `start ${s.hang}/${s.past}`).toBeLessThan(2.5);
  }
  for (const e of result.ends) {
    expect(Math.abs(e.past - e.hang), `end ${e.hang}/${e.past}`).toBeLessThan(2.5);
  }
});
