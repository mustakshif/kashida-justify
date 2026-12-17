import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const TEXT = 'شح في الإمدادات الغذائية والطبية وارتفاع أسعار السلع في تعز';
const SR_ONLY =
  'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap';

test('screen-reader-only text takes no room in the layout', async ({ page }) => {
  // News cards append visually hidden text (e.g. a video duration) right after the title
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath, text, srOnly }) => {
      const { justify } = await import(observerPath);
      const make = (html: string) => {
        const p = document.createElement('p');
        p.dir = 'rtl';
        p.style.cssText = 'width:172px;font:18px/1.6 serif';
        p.innerHTML = html;
        document.body.prepend(p);
        return p;
      };
      const withSr = make(`${text}<span class="sr" style="${srOnly}">مدة الفيديو دقيقة واحدة</span>`);
      const plain = make(text);
      const a = justify(withSr, { lazy: false });
      const b = justify(plain, { lazy: false });
      const lines = (c: any) => c.getLastLayout().map((l: any) => l.words.length).join(',');
      const out = {
        withSr: lines(a),
        plain: lines(b),
        words: a.getPrepared().words.length,
        srInInteractive: !!withSr.querySelector('[data-kashida-interactive] .sr'),
      };
      a.destroy();
      b.destroy();
      return { ...out, restored: withSr.querySelectorAll('.sr').length };
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts`, text: TEXT, srOnly: SR_ONLY }
  );
  expect(r.withSr).toBe(r.plain);
  expect(r.words).toBe(TEXT.split(' ').length);
  expect(r.srInInteractive).toBe(true);
  expect(r.restored).toBe(1);
});

test('line-clamped elements render single-DOM so WebKit adds no false ellipsis', async ({ page }) => {
  // WebKit draws its line-clamp ellipsis whenever the clamped content holds a positioned box
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath, text }) => {
      const { justify } = await import(observerPath);
      const el = document.createElement('span');
      el.dir = 'rtl';
      el.style.cssText =
        'display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;width:172px;font:18px/1.6 serif';
      el.textContent = text;
      document.body.prepend(el);
      const nativeHeight = el.getBoundingClientRect().height;
      const c = justify(el, { lazy: false });
      const positioned = [...el.querySelectorAll('*')].some(
        (e) => getComputedStyle(e).position !== 'static'
      );
      const out = {
        positioned,
        hasTatweel: el.textContent!.includes('ـ'),
        sameHeight: Math.abs(el.getBoundingClientRect().height - nativeHeight) < 0.5,
      };
      c.destroy();
      return { ...out, restored: el.textContent === text };
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts`, text: TEXT }
  );
  expect(r.positioned).toBe(false);
  expect(r.hasTatweel).toBe(true);
  expect(r.sameHeight).toBe(true);
  expect(r.restored).toBe(true);
});

test('justifies even where the site forces another alignment with !important', async ({ page }) => {
  await page.goto('/');
  const rows = await page.evaluate(
    async ({ observerPath }) => {
      const { justify } = await import(observerPath);
      const style = document.createElement('style');
      style.textContent = '.forced, .forced * { text-align: right !important; }';
      document.head.appendChild(style);
      const out: string[] = [];
      for (const mode of ['c-dom', 'single-dom']) {
        const p = document.createElement('p');
        p.className = 'forced';
        p.dir = 'rtl';
        p.style.cssText = 'width:172px;font:18px/1.8 serif;margin:0';
        p.textContent = 'شح في الإمدادات الغذائية والطبية وارتفاع أسعار السلع في تعز وصنعاء';
        document.body.prepend(p);
        const before = p.getAttribute('style');
        const c = justify(p, { lazy: false, mode, hangingPunctuation: false });
        const lines = c.getLastLayout();
        const layer = (p.querySelector('[data-kashida-visual]') ?? p) as HTMLElement;
        const box = p.getBoundingClientRect();
        // Left end (RTL line end) of every rendered line
        const ends: number[] = [];
        const r = document.createRange();
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode() as Text | null); ) {
          r.selectNodeContents(n);
          for (const rect of r.getClientRects()) {
            const k = Math.round((rect.top - box.top) / 32.4);
            ends[k] = Math.min(ends[k] ?? Infinity, rect.left);
          }
        }
        lines.forEach((l: any, k: number) => {
          if (!l.isLastLine && Math.abs(ends[k]! - box.left) > 1.5) {
            out.push(`${mode}: line ${k} ends ${(ends[k]! - box.left).toFixed(1)}px short`);
          }
        });
        c.destroy();
        if (p.getAttribute('style') !== before) {
          out.push(`${mode}: style not restored: ${p.getAttribute('style')}`);
        }
        p.remove();
      }
      style.remove();
      return out;
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts` }
  );
  expect(rows).toEqual([]);
});

test('spaces inside a styled run are measured in its style, also after re-preparing', async ({ page }) => {
  // The renderer puts the space between two words of one element inside it: a gap in `<b>` is
  // the bold space (Alyamama: 0.3px wider), and two of them overflowed a line. A larger size
  // makes the difference plain in any font.
  await page.goto('/');
  const r = await page.evaluate(
    async ({ observerPath }) => {
      const { justify } = await import(observerPath);
      const p = document.createElement('p');
      p.dir = 'rtl';
      p.style.cssText = 'width:300px;font:20px/1.8 serif';
      p.innerHTML =
        'في هذا النص <span style="font-size:1.6em">كلمات كبيرة متتالية هنا</span> ثم يعود النص إلى حجمه المعتاد في بقية الفقرة حتى نهايتها';
      document.body.prepend(p);
      const c = justify(p, { lazy: false });
      const gaps = () => {
        const prepared = c.getPrepared();
        const at = (raw: string) => prepared.words.find((w: any) => w.raw === raw);
        return {
          space: prepared.spaceWidth,
          inner: at('كبيرة').spaceAfter ?? prepared.spaceWidth,
          after: at('هنا').spaceAfter ?? prepared.spaceWidth,
        };
      };
      const first = gaps();
      c.reprepare();
      const again = gaps();
      // Every laid-out line renders as one row: none wraps early
      const vis = p.querySelector('[data-kashida-visual]')!;
      // Glyphs of different sizes on one row differ in top and bottom: group by centre
      const centres: number[] = [];
      const walker = document.createTreeWalker(vis, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const rect of range.getClientRects()) {
          if (rect.width > 0) centres.push((rect.top + rect.bottom) / 2);
        }
      }
      centres.sort((a, b) => a - b);
      const rows = centres.filter((y, i) => i === 0 || y - centres[i - 1]! > 18);
      const lines = c.getLastLayout().length;
      c.destroy();
      p.remove();
      return { first, again, rows: rows.length, lines };
    },
    { observerPath: `/@fs${process.cwd()}/src/render/observer.ts` }
  );
  for (const g of [r.first, r.again]) {
    expect(g.inner).toBeGreaterThan(g.space * 1.4);
    expect(g.after).toBeCloseTo(g.space, 1);
  }
  expect(r.rows).toBe(r.lines);
});
