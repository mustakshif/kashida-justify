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
