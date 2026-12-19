import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const SAMPLE =
  'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة';

test.describe('batched and lazy layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');
  });

  test('justifyAll and resizes lay out every paragraph in one frame, matching the DOM', async ({
    page,
  }) => {
    const observerModule = `/@fs${process.cwd()}/src/render/observer.ts`;
    const result = await page.evaluate(
      async ({ modulePath, sample }) => {
        const { justifyAll } = await import(modulePath);
        const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
        let frameNo = 0;
        let ticking = true;
        const tick = () => {
          frameNo++;
          if (ticking) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);

        const host = document.createElement('div');
        host.dir = 'rtl';
        host.style.cssText = 'width: 420px; font: 18px/1.9 serif;';
        document.body.prepend(host);
        const ps = Array.from({ length: 12 }, (_, i) => {
          const p = document.createElement('p');
          p.textContent = sample.split(' ').slice(i % 5).join(' ') + ' ' + sample;
          host.appendChild(p);
          return p;
        });
        const layoutFrames: number[] = [];
        const ctrls = justifyAll(ps, { onLayout: () => layoutFrames.push(frameNo) });

        const lineCount = (p: HTMLElement) => {
          const visual = p.querySelector('[data-kashida-visual]')!;
          const walker = document.createTreeWalker(visual, NodeFilter.SHOW_TEXT);
          const tops: number[] = [];
          let n: Node | null;
          while ((n = walker.nextNode())) {
            if (!n.textContent?.trim()) continue;
            const r = document.createRange();
            r.selectNodeContents(n);
            for (const cr of Array.from(r.getClientRects())) {
              const t = Math.round(cr.top);
              if (cr.width > 0 && !tops.some((x) => Math.abs(x - t) <= 4)) tops.push(t);
            }
          }
          return tops.length;
        };
        const snapshot = (width: number) =>
          ctrls.map((c: any, i: number) => {
            const lines = c.getLastLayout();
            return {
              solverLines: lines.length,
              domLines: lineCount(ps[i]!),
              fits: lines.every((l: any) => l.isLastLine || l.stretchedLineWidth + (l.words.length - 1) * Math.min(0, l.extraWordSpacing) <= width - 0.5),
            };
          });

        const initialFrames = new Set(layoutFrames);
        const initial = snapshot(420);
        layoutFrames.length = 0;
        host.style.width = '300px';
        await frame();
        await frame();
        await frame();
        const resizeFrames = new Set(layoutFrames);
        const resized = snapshot(300);
        ticking = false;
        ctrls.forEach((c: any) => c.destroy());
        host.remove();
        return {
          initialLayouts: initialFrames.size,
          resizeLayoutCount: layoutFrames.length,
          resizeFrames: resizeFrames.size,
          initial,
          resized,
        };
      },
      { modulePath: observerModule, sample: SAMPLE }
    );

    expect(result.initialLayouts).toBe(1);
    expect(result.resizeLayoutCount).toBe(12);
    expect(result.resizeFrames).toBe(1);
    for (const s of [...result.initial, ...result.resized]) {
      expect(s.fits).toBe(true);
      expect(s.domLines).toBe(s.solverLines);
    }
    expect(result.resized[0]!.solverLines).toBeGreaterThan(result.initial[0]!.solverLines);
  });

  test('lazy mode lays out only near the viewport and catches up on scroll', async ({ page }) => {
    const observerModule = `/@fs${process.cwd()}/src/render/observer.ts`;
    const result = await page.evaluate(
      async ({ modulePath, sample }) => {
        const { justifyAll } = await import(modulePath);
        const frames = async (n: number) => {
          for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
        };
        window.scrollTo(0, 0);
        const host = document.createElement('div');
        host.dir = 'rtl';
        host.style.cssText = 'width: 420px; font: 18px/1.9 serif;';
        document.body.prepend(host);
        const ps = Array.from({ length: 60 }, () => {
          const p = document.createElement('p');
          p.textContent = sample;
          host.appendChild(p);
          return p;
        });
        const far = ps[59]!;
        const farOriginal = far.innerHTML;
        const ctrls = justifyAll(ps, { lazy: true });
        const isRendered = (p: HTMLElement) => !!p.querySelector('[data-kashida-root]');

        const nearRenderedAtMount = isRendered(ps[0]!);
        const farUntouched = !isRendered(far) && far.innerHTML === farOriginal;

        // Resizing while far away only marks the paragraph stale
        host.style.width = '320px';
        await frames(3);
        const farStillUntouched = !isRendered(far);
        const first = ctrls[0].getLastLayout()[0];
        // As set: natural width, tightened on a compressed line
        const nearWidthAfterResize = first
          ? first.stretchedLineWidth + (first.words.length - 1) * Math.min(0, first.extraWordSpacing)
          : 0;

        // A rendered paragraph that scrolls far away and is resized catches up on return
        far.scrollIntoView();
        await frames(4);
        const farRenderedOnScroll = isRendered(far);
        const farFits = ctrls[59]
          .getLastLayout()
          .every((l: any) => l.isLastLine || l.stretchedLineWidth + (l.words.length - 1) * Math.min(0, l.extraWordSpacing) <= 320 - 0.5);
        const firstBefore = ctrls[0].getLastLayout().length;
        host.style.width = '240px';
        await frames(3);
        const firstUnchangedWhileFar = ctrls[0].getLastLayout().length === firstBefore;
        window.scrollTo(0, 0);
        await frames(4);
        const firstFitsAfterReturn = ctrls[0]
          .getLastLayout()
          .every((l: any) => l.isLastLine || l.stretchedLineWidth + (l.words.length - 1) * Math.min(0, l.extraWordSpacing) <= 240 - 0.5);
        const firstRelaidAfterReturn = ctrls[0].getLastLayout().length > firstBefore;

        ctrls.forEach((c: any) => c.destroy());
        const restored = far.innerHTML === farOriginal;
        host.remove();
        return {
          nearRenderedAtMount,
          farUntouched,
          farStillUntouched,
          nearWidthAfterResize,
          farRenderedOnScroll,
          farFits,
          firstUnchangedWhileFar,
          firstFitsAfterReturn,
          firstRelaidAfterReturn,
          restored,
        };
      },
      { modulePath: observerModule, sample: SAMPLE }
    );

    expect(result.nearRenderedAtMount).toBe(true);
    expect(result.farUntouched).toBe(true);
    expect(result.farStillUntouched).toBe(true);
    expect(result.nearWidthAfterResize).toBeLessThanOrEqual(320 - 0.5);
    expect(result.farRenderedOnScroll).toBe(true);
    expect(result.farFits).toBe(true);
    expect(result.firstUnchangedWhileFar).toBe(true);
    expect(result.firstFitsAfterReturn).toBe(true);
    expect(result.firstRelaidAfterReturn).toBe(true);
    expect(result.restored).toBe(true);
  });
});
