import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

test.describe('kashida-justify browser alignment, rich-text & WebFont resilience', () => {
  test('C-DOM aligns layers, merges multi-word <a> links, and suppresses interactive ink/underline leaks', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');

    const check = await page.evaluate(() => {
      const host = document.getElementById('justifyTarget')!;
      const visual = host.querySelector<HTMLElement>('[data-kashida-visual]')!;
      const interactive = host.querySelector<HTMLElement>(
        '[data-kashida-interactive]'
      )!;

      const forbiddenBlocks = host.querySelectorAll('div, br').length;
      const ariaHidden = visual.getAttribute('aria-hidden');

      // Multi-word <a href="#arabic">الخطوط العربية</a> must remain 1 single <a> per layer
      const visualLinks = visual.querySelectorAll('a[href="#arabic"]');
      const interactiveLinks = interactive.querySelectorAll('a[href="#arabic"]');
      const interactiveLinkStyle = getComputedStyle(interactiveLinks[0]!);

      function getLineTops(root: HTMLElement): number[] {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const tops: number[] = [];
        let node: Node | null;
        while ((node = walker.nextNode())) {
          if (!node.textContent?.trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(node);
          for (const cr of Array.from(r.getClientRects())) {
            if (cr.width > 0 && cr.height > 0) {
              const t = Math.round(cr.top);
              if (!tops.some((x) => Math.abs(x - t) <= 4)) tops.push(t);
            }
          }
        }
        return tops.sort((a, b) => a - b);
      }

      const vTops = getLineTops(visual);
      const iTops = getLineTops(interactive);

      return {
        forbiddenBlocks,
        ariaHidden,
        visualLinkCount: visualLinks.length,
        interactiveLinkCount: interactiveLinks.length,
        interactiveLinkColor: interactiveLinkStyle.color,
        interactiveLinkTextDecorationLine:
          interactiveLinkStyle.textDecorationLine,
        vLineCount: vTops.length,
        iLineCount: iTops.length,
        maxTopDiff:
          vTops.length === iTops.length
            ? Math.max(...vTops.map((t, idx) => Math.abs(t - iTops[idx]!)), 0)
            : 999,
      };
    });

    expect(check.forbiddenBlocks).toBe(0);
    expect(check.ariaHidden).toBe('true');
    expect(check.visualLinkCount).toBe(1);
    expect(check.interactiveLinkCount).toBe(1);
    expect(check.interactiveLinkColor).toBe('rgba(0, 0, 0, 0)');
    expect(check.interactiveLinkTextDecorationLine).toBe('none');
    expect(check.vLineCount).toBe(check.iLineCount);
    expect(check.maxTopDiff).toBeLessThanOrEqual(1.5);
  });

  test('dynamically switching to Cairo at 269px auto-reprepares after font download with zero premature line overflow', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');

    const cairoResult = await page.evaluate(async () => {
      const fontSelect = document.getElementById(
        'fontSelect'
      ) as HTMLSelectElement;
      fontSelect.value = 'cairo';
      fontSelect.dispatchEvent(new Event('change'));

      const widthSlider = document.getElementById(
        'widthSlider'
      ) as HTMLInputElement;
      widthSlider.value = '269';
      widthSlider.dispatchEvent(new Event('input'));

      // Wait for automatic WebFont loading & observer auto-reprepare (DO NOT call reprepare manually!)
      await document.fonts.ready;
      await new Promise((r) => setTimeout(r, 450));

      const host = document.getElementById('justifyTarget')!;
      const visual = host.querySelector<HTMLElement>('[data-kashida-visual]')!;

      function getActualVisualLines(el: HTMLElement): string[] {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const items: Array<{ word: string; top: number }> = [];
        let n: Node | null;
        while ((n = walker.nextNode())) {
          const text = n.textContent ?? '';
          const re = /\S+/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text))) {
            const range = document.createRange();
            range.setStart(n, m.index);
            range.setEnd(n, m.index + m[0].length);
            const rect = range.getBoundingClientRect();
            items.push({ word: m[0], top: Math.round(rect.top) });
          }
        }
        const byTop = new Map<number, string[]>();
        for (const it of items) {
          let key = Array.from(byTop.keys()).find(
            (k) => Math.abs(k - it.top) <= 4
          );
          if (key === undefined) {
            key = it.top;
            byTop.set(key, []);
          }
          byTop.get(key)!.push(it.word);
        }
        return Array.from(byTop.entries())
          .sort((a, b) => a[0] - b[0])
          .map((e) => e[1].join(' '));
      }

      const dbg = (
        window as unknown as {
          __kashidaDebug: {
            getCDomController: () => {
              getLastLayout: () => Array<{
                words: Array<{ raw: string }>;
                selectedOptions: Array<{
                  renderVisual: (w: string) => string | HTMLElement;
                } | null>;
              }>;
            };
          };
        }
      ).__kashidaDebug;

      const kpLines = dbg
        .getCDomController()
        .getLastLayout()
        .map((line) =>
          line.words
            .map((w, i) => {
              const opt = line.selectedOptions[i];
              if (!opt) return w.raw;
              const v = opt.renderVisual(w.raw);
              return typeof v === 'string' ? v : v.textContent ?? w.raw;
            })
            .join(' ')
        );

      const domLines = getActualVisualLines(visual);
      return { kpLines, domLines };
    });

    // Actual rendered DOM lines must match Knuth-Plass lines 1-to-1 (zero overflow wrapping!)
    expect(cairoResult.domLines).toEqual(cairoResult.kpLines);
  });

  test('selection stays clean, Amiri OpenType feature triggers DOM sandbox, and destroy() restores DOM', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-interactive]');

    const result = await page.evaluate(async () => {
      const interactive = document.querySelector<HTMLElement>(
        '#justifyTarget [data-kashida-interactive]'
      )!;
      const nativeText = document.getElementById('nativeTarget')!.textContent!;
      const range = document.createRange();
      range.selectNodeContents(interactive);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      const selected = sel.toString();

      // Switch to Amiri + "ss01" 1 to trigger DOM sandbox measurement
      const fontSelect = document.getElementById(
        'fontSelect'
      ) as HTMLSelectElement;
      fontSelect.value = 'amiri';
      fontSelect.dispatchEvent(new Event('change'));

      const featureSelect = document.getElementById(
        'featureSelect'
      ) as HTMLSelectElement;
      featureSelect.value = '"ss01" 1';
      featureSelect.dispatchEvent(new Event('change'));

      const sandboxExists = !!document.querySelector('[data-kashida-sandbox]');
      const host = document.getElementById('justifyTarget')!;
      const dbg = (
        window as unknown as {
          __kashidaDebug: {
            getCDomController: () => { destroy: () => void };
          };
        }
      ).__kashidaDebug;

      dbg.getCDomController().destroy();
      return {
        selected,
        nativeText,
        hasTatweel: selected.includes('\u0640'),
        hasNewline: selected.includes('\n'),
        sandboxExists,
        hasRootAfterDestroy: !!host.querySelector('[data-kashida-root]'),
        hasLinkAfterDestroy: !!host.querySelector('a[href="#arabic"]'),
      };
    });

    expect(result.hasTatweel).toBe(false);
    expect(result.hasNewline).toBe(false);
    expect(result.selected).toBe(result.nativeText);
    expect(result.sandboxExists).toBe(true);
    expect(result.hasRootAfterDestroy).toBe(false);
    expect(result.hasLinkAfterDestroy).toBe(true);
  });

  test('rich inline content survives: no spaces at element boundaries, NBSP, <br>, <img>, ids, re-justify', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');

    const r = await page.evaluate(() => {
      type Ctrl = { destroy: () => void };
      const dbg = (window as unknown as {
        __kashidaDebug: { justify: (el: HTMLElement, o?: object) => Ctrl };
      }).__kashidaDebug;
      const svg =
        'data:image/svg+xml,' +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>');
      const html =
        'انظر <a href="#x" id="ref1">الرابط</a>، ثم كلمة<sup>1</sup> صفحة&nbsp;١٢ <b>ال</b>كتاب' +
        `<br>سطر <img src="${svg}" width="20" height="10" alt="icon"> جديد تتميز الخطوط العربية بجمال اتصال حروفها`;
      const norm = (t: string) => t.replace(/[ \t\n\r]+/g, ' ').trim();

      function mount(): HTMLElement {
        const el = document.createElement('p');
        el.dir = 'rtl';
        el.style.width = '260px';
        el.innerHTML = html;
        document.body.appendChild(el);
        return el;
      }

      const cHost = mount();
      const original = norm(cHost.textContent!);
      dbg.justify(cHost);
      dbg.justify(cHost); // second call must replace, not nest
      const visual = cHost.querySelector<HTMLElement>('[data-kashida-visual]')!;
      const interactive = cHost.querySelector<HTMLElement>('[data-kashida-interactive]')!;

      const sHost = mount();
      sHost.querySelector('a')!.id = 'ref2';
      dbg.justify(sHost, { mode: 'single-dom' });

      return {
        original,
        interactiveText: norm(interactive.textContent!),
        visualText: norm(visual.textContent!.replace(/ـ/g, '')),
        singleText: norm(sHost.textContent!.replace(/ـ/g, '')),
        roots: cHost.querySelectorAll('[data-kashida-root]').length,
        brs: [visual.querySelectorAll('br').length, interactive.querySelectorAll('br').length,
          sHost.querySelectorAll('br').length],
        imgs: [visual.querySelectorAll('img').length, interactive.querySelectorAll('img').length,
          sHost.querySelectorAll('img').length],
        ref1InInteractive: interactive.querySelectorAll('#ref1').length,
        ref1Total: document.querySelectorAll('#ref1').length,
        ref2: sHost.querySelectorAll('#ref2').length,
      };
    });

    expect(r.interactiveText).toBe(r.original);
    expect(r.visualText).toBe(r.original);
    expect(r.singleText).toBe(r.original);
    expect(r.original).toContain('الرابط،');
    expect(r.original).toContain('صفحة ١٢');
    expect(r.roots).toBe(1);
    expect(r.brs).toEqual([1, 1, 1]);
    expect(r.imgs).toEqual([1, 1, 1]);
    expect(r.ref1InInteractive).toBe(1);
    expect(r.ref1Total).toBe(1);
    expect(r.ref2).toBe(1);
  });

  test('DOM lines match solver lines under scale() transforms and host spacing/stretch styles', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');

    const r = await page.evaluate(async () => {
      type Line = {
        words: Array<{ raw: string }>;
        selectedOptions: Array<{ renderVisual: (w: string) => string | HTMLElement } | null>;
      };
      const dbg = (window as unknown as {
        __kashidaDebug: {
          justify: (el: HTMLElement, o?: object) => { getLastLayout: () => Line[] };
        };
      }).__kashidaDebug;

      const scenarios = [
        { name: 'scale', wrapper: 'transform: scale(0.8); transform-origin: top right', el: '' },
        { name: 'word-spacing', wrapper: '', el: 'word-spacing: 3px' },
        { name: 'kerning-off', wrapper: '', el: 'font-kerning: none' },
      ];
      const results: Record<string, { domLines: string[]; kpLines: string[] }> = {};
      for (const sc of scenarios) {
      const wrapper = document.createElement('div');
      wrapper.style.cssText = sc.wrapper;
      const el = document.createElement('p');
      el.dir = 'rtl';
      el.style.cssText = sc.el;
      el.style.width = '269px';
      el.textContent =
        'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة.';
      wrapper.appendChild(el);
      document.body.appendChild(wrapper);

      const ctrl = dbg.justify(el, { observeResize: false });
      const visual = el.querySelector<HTMLElement>('[data-kashida-visual]')!;

      const items: Array<{ word: string; top: number }> = [];
      const walker = document.createTreeWalker(visual, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const text = n.textContent ?? '';
        const re = /\S+/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) {
          const range = document.createRange();
          range.setStart(n, m.index);
          range.setEnd(n, m.index + m[0].length);
          items.push({ word: m[0], top: Math.round(range.getBoundingClientRect().top) });
        }
      }
      const byTop = new Map<number, string[]>();
      for (const it of items) {
        let key = Array.from(byTop.keys()).find((k) => Math.abs(k - it.top) <= 3);
        if (key === undefined) {
          key = it.top;
          byTop.set(key, []);
        }
        byTop.get(key)!.push(it.word);
      }
      const domLines = Array.from(byTop.entries())
        .sort((a, b) => a[0] - b[0])
        .map((e) => e[1].join(' '));
      const kpLines = ctrl.getLastLayout().map((line) =>
        line.words
          .map((w, i) => {
            const opt = line.selectedOptions[i];
            if (!opt) return w.raw;
            const v = opt.renderVisual(w.raw);
            return typeof v === 'string' ? v : v.textContent ?? w.raw;
          })
          .join(' ')
      );
      results[sc.name] = { domLines, kpLines };
      }
      return results;
    });

    for (const [name, res] of Object.entries(r)) {
      expect(res.domLines, name).toEqual(res.kpLines);
    }
  });

  test('a single-word early-break line still forces the wrap', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');
    const linesModule = `/@fs${process.cwd()}/src/render/lines.ts`;

    const tops = await page.evaluate(async (modulePath) => {
      const { renderLines } = (await import(modulePath)) as {
        renderLines: (...args: unknown[]) => void;
      };
      const token = (raw: string) => ({
        raw,
        fragments: [{ text: raw, ancestors: [], profile: null, atomic: null }],
        profile: null,
        breaksBefore: [],
        breaksAfter: [],
      });
      const word = (raw: string, baseWidth: number) => ({
        raw,
        isArabic: true,
        baseWidth,
        options: [],
      });
      // DP decided: "كلمة" alone on line 1 although "أخرى" (40px) would still fit
      const lines = [
        { words: [word('كلمة', 30)], selectedOptions: [null], stretchedLineWidth: 30,
          extraWordSpacing: 0, spaceRatio: 1, isLastLine: false },
        { words: [word('أخرى', 40)], selectedOptions: [null], stretchedLineWidth: 40,
          extraWordSpacing: 0, spaceRatio: 1, isLastLine: true },
      ];
      const el = document.createElement('p');
      el.dir = 'rtl';
      el.style.cssText = 'width: 260px; text-align: justify; margin: 0';
      document.body.appendChild(el);
      const frag = document.createDocumentFragment();
      renderLines(frag, lines, 5, 260, [token('كلمة'), token('أخرى')],
        { kind: 'visual', disablePointerEvents: false, keepIds: true }, 0);
      el.appendChild(frag);

      const topOf = (text: string) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let n: Node | null;
        while ((n = walker.nextNode())) {
          if (n.textContent === text) {
            const r = document.createRange();
            r.selectNodeContents(n);
            return Math.round(r.getBoundingClientRect().top);
          }
        }
        return -1;
      };
      return [topOf('كلمة'), topOf('أخرى')];
    }, linesModule);

    expect(tops[0]).toBeGreaterThanOrEqual(0);
    expect(tops[1]).toBeGreaterThan(tops[0]!);
  });
});

