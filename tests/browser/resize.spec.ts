import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const SAMPLE =
  'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة';

test('re-measures when the font size changes but the width does not', async ({ page }) => {
  // Responsive type (media queries, clamp()/vw) can shrink the font at a fixed column width
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath, sample }) => {
      const { justify } = await import(observerPath);
      const frames = () =>
        new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 50))));
      const make = (size: number) => {
        const p = document.createElement('p');
        p.dir = 'rtl';
        p.style.cssText = `width:320px;font:${size}px/1.9 serif`;
        p.textContent = sample;
        document.body.prepend(p);
        return p;
      };
      const live = make(22);
      const ctrl = justify(live, { lazy: false });
      await frames();
      live.style.fontSize = '17px';
      await frames();
      const fresh = make(17);
      const freshCtrl = justify(fresh, { lazy: false });
      await frames();
      const lines = (c: any) => c.getLastLayout().map((l: any) => l.words.length).join(',');
      const out = {
        live: lines(ctrl),
        fresh: lines(freshCtrl),
        liveSpace: ctrl.getPrepared().spaceWidth,
        freshSpace: freshCtrl.getPrepared().spaceWidth,
      };
      ctrl.destroy();
      freshCtrl.destroy();
      return out;
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts`, sample: SAMPLE }
  );
  expect(r.live).toBe(r.fresh);
  expect(Math.abs(r.liveSpace - r.freshSpace)).toBeLessThan(0.01);
});
