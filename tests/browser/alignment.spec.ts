import { expect, test } from '@playwright/test';

test.describe('kashida-justify browser alignment, rich-text & WebFont resilience', () => {
  test('C-DOM aligns layers, merges multi-word <a> links, and suppresses interactive ink/underline leaks', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('#cDomTarget [data-kashida-visual]');

    const check = await page.evaluate(() => {
      const host = document.getElementById('cDomTarget')!;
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
    await page.waitForSelector('#cDomTarget [data-kashida-visual]');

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

      const host = document.getElementById('cDomTarget')!;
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
    await page.waitForSelector('#cDomTarget [data-kashida-interactive]');

    const result = await page.evaluate(async () => {
      const interactive = document.querySelector<HTMLElement>(
        '#cDomTarget [data-kashida-interactive]'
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
      const host = document.getElementById('cDomTarget')!;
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
});
