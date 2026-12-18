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

test('during a resize the interactive layer waits for the width to settle, unless touched', async ({
  page,
}) => {
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath, sample }) => {
      const { justify } = await import(observerPath);
      const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
      const frames = () =>
        new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 20))));
      const p = document.createElement('p');
      p.dir = 'rtl';
      p.style.cssText = 'width:360px;font:20px/1.9 serif';
      p.textContent = sample;
      document.body.prepend(p);
      const ctrl = justify(p, { lazy: false });
      await frames();
      const visual = p.querySelector('[data-kashida-visual]') as HTMLElement;
      const interactive = p.querySelector('[data-kashida-interactive]') as HTMLElement;
      // Words per rendered line, read from the layer's own text
      const breaks = (layer: HTMLElement) => {
        const counts: number[] = [];
        let lastMid: number | null = null;
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode() as Text | null); ) {
          for (const m of n.data.matchAll(/[^ ]+/g)) {
            const range = document.createRange();
            range.setStart(n, m.index!);
            range.setEnd(n, m.index! + m[0].length);
            const rect = range.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (lastMid === null || Math.abs(mid - lastMid) > 12) counts.push(0);
            counts[counts.length - 1]!++;
            lastMid = mid;
          }
        }
        return counts.join(',');
      };
      const solver = () => ctrl.getLastLayout().map((l: any) => l.words.length).join(',');

      // A width change seen by the ResizeObserver: the visual layer follows at once
      const before = interactive.innerHTML;
      p.style.width = '300px';
      await frames();
      const resized = {
        visual: breaks(visual) === solver(),
        interactiveWaits: interactive.innerHTML === before,
        clipped: interactive.style.overflow === 'clip',
      };
      await wait(250);
      const settled = {
        interactive: breaks(interactive) === solver(),
        unclipped: interactive.style.overflow === '',
      };

      // Pressing on the paragraph renders a waiting interactive layer before hit-testing
      p.style.width = '340px';
      await frames();
      const waiting = interactive.innerHTML;
      interactive.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const pressed = interactive.innerHTML !== waiting && breaks(interactive) === solver();

      // An explicit relayout renders both layers at once
      await wait(250);
      p.style.width = '280px';
      const prior = interactive.innerHTML;
      ctrl.relayout();
      const explicit = interactive.innerHTML !== prior && breaks(interactive) === solver();

      ctrl.destroy();
      p.remove();
      return { resized, settled, pressed, explicit };
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts`, sample: SAMPLE }
  );
  expect(r.resized).toEqual({ visual: true, interactiveWaits: true, clipped: true });
  expect(r.settled).toEqual({ interactive: true, unclipped: true });
  expect(r.pressed).toBe(true);
  expect(r.explicit).toBe(true);
});

test('a resize that keeps the layout leaves the DOM in place', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath, linesPath, sample }) => {
      const { justify } = await import(observerPath);
      const { sameRendering } = await import(linesPath);
      const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
      const frames = () =>
        new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 20))));
      const p = document.createElement('p');
      p.dir = 'rtl';
      p.style.cssText = 'width:360px;font:20px/1.9 serif';
      p.textContent = sample;
      document.body.prepend(p);
      const ctrl = justify(p, { lazy: false });
      await frames();
      const visual = p.querySelector('[data-kashida-visual]') as HTMLElement;
      const interactive = p.querySelector('[data-kashida-interactive]') as HTMLElement;
      let kept = 0;
      let rebuilt = 0;
      let wrong = 0;
      for (let w = 359; w >= 320; w--) {
        const before = ctrl.getLastLayout();
        const visualNode = visual.firstChild;
        const interactiveNode = interactive.firstChild;
        p.style.width = `${w}px`;
        await frames();
        // Let a waiting interactive layer render, so each step starts from both layers built
        await wait(170);
        const same = sameRendering(before, ctrl.getLastLayout());
        const untouched = visual.firstChild === visualNode && interactive.firstChild === interactiveNode;
        if (same && untouched) kept++;
        else if (!same && !untouched) rebuilt++;
        else wrong++;
      }
      // The kept DOM still breaks where the solver does
      const counts: number[] = [];
      let lastMid: number | null = null;
      const walker = document.createTreeWalker(visual, NodeFilter.SHOW_TEXT);
      for (let n; (n = walker.nextNode() as Text | null); ) {
        for (const m of n.data.matchAll(/[^ ]+/g)) {
          const range = document.createRange();
          range.setStart(n, m.index!);
          range.setEnd(n, m.index! + m[0].length);
          const rect = range.getBoundingClientRect();
          const mid = rect.top + rect.height / 2;
          if (lastMid === null || Math.abs(mid - lastMid) > 12) counts.push(0);
          counts[counts.length - 1]!++;
          lastMid = mid;
        }
      }
      const breaksMatch =
        counts.join(',') === ctrl.getLastLayout().map((l: any) => l.words.length).join(',');
      ctrl.destroy();
      p.remove();
      return { kept, rebuilt, wrong, breaksMatch };
    },
    {
      observerPath: `/@fs${process.cwd()}/src/render/observer.ts`,
      linesPath: `/@fs${process.cwd()}/src/render/lines.ts`,
      sample: SAMPLE,
    }
  );
  expect(r.wrong).toBe(0);
  expect(r.kept).toBeGreaterThan(0);
  expect(r.rebuilt).toBeGreaterThan(0);
  expect(r.breaksMatch).toBe(true);
});

test('while a width keeps changing, each change is laid out before the frame paints, without a ResizeObserver loop error', async ({
  page,
}) => {
  // Laid out a frame late, the old lines paint once rewrapped by the browser at the new width
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath, sample }) => {
      const { justify } = await import(observerPath);
      const errors: string[] = [];
      window.addEventListener('error', (e) => errors.push(e.message));
      const frame = () => new Promise((res) => requestAnimationFrame(res));
      const task = () => new Promise((res) => setTimeout(res, 0));
      const p = document.createElement('p');
      p.dir = 'rtl';
      p.style.cssText = 'width:320px;font:20px/1.9 serif';
      p.textContent = sample;
      document.body.prepend(p);
      let commits = 0;
      const ctrl = justify(p, { lazy: false, onLayout: () => commits++ });
      for (let i = 0; i < 4; i++) await frame();
      // Created after the library's, this observer reports after it, just before the paint
      let committedAtChange = -1;
      const paintedLaidOut: boolean[] = [];
      new ResizeObserver(() => {
        if (committedAtChange >= 0) paintedLaidOut.push(commits > committedAtChange);
        committedAtChange = -1;
      }).observe(p);
      await frame();
      for (const width of [300, 280, 260, 240, 260, 300]) {
        // A few frames apart, so a layout left for the next frame has run by the next change
        for (let i = 0; i < 3; i++) await frame();
        // Between frames, like a pointer or resize event during a drag
        await task();
        committedAtChange = commits;
        p.style.width = `${width}px`;
      }
      for (let i = 0; i < 20; i++) await frame();
      ctrl.destroy();
      p.remove();
      return { paintedLaidOut, errors };
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts`, sample: SAMPLE }
  );
  // Only the first change, which only the ResizeObserver sees, paints a frame late
  expect(r.paintedLaidOut).toEqual([false, true, true, true, true, true]);
  expect(r.errors).toEqual([]);
});
