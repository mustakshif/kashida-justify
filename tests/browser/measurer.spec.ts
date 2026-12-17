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

test('measures a word opening with punctuation as it renders after an Arabic word', async ({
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
