import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const SAMPLE =
  'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة';

const src = (path: string) => `/@fs${process.cwd()}/src/${path}`;
const TATWEEL = 'ـ';

test.describe('integration entries', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#justifyTarget [data-kashida-visual]');
  });

  test('justifyAll accepts a selector, and update() re-runs with new options and modes', async ({
    page,
  }) => {
    const r = await page.evaluate(
      async ({ observerPath, sample }) => {
        const { justifyAll } = await import(observerPath);
        const box = document.createElement('section');
        box.innerHTML = [0, 1, 2]
          .map(() => `<p class="kj" dir="rtl" style="width:300px;font:18px/1.9 serif">${sample}</p>`)
          .join('');
        document.body.prepend(box);
        const ctrls = justifyAll('p.kj', {}, box);
        const stretched = () =>
          ctrls[0].getLastLayout().reduce(
            (n: number, l: any) => n + l.selectedOptions.filter(Boolean).length,
            0
          );
        const before = stretched();
        ctrls[0].update({ maxKashidaWidth: 0 });
        const noKashida = stretched();
        ctrls[0].update({ mode: 'single-dom' });
        const p0 = box.querySelector('p')!;
        const singleDom = !p0.querySelector('[data-kashida-root]');
        ctrls[0].update({ mode: 'c-dom', maxKashidaWidth: 1.25 });
        const backToCDom = !!p0.querySelector('[data-kashida-root]');
        ctrls.forEach((c: any) => c.destroy());
        const restored = p0.innerHTML === sample;
        box.remove();
        return { count: ctrls.length, before, noKashida, singleDom, backToCDom, restored };
      },
      { observerPath: src('render/observer.ts'), sample: SAMPLE }
    );
    expect(r.count).toBe(3);
    expect(r.before).toBeGreaterThan(0);
    expect(r.noKashida).toBe(0);
    expect(r.singleDom).toBe(true);
    expect(r.backToCDom).toBe(true);
    expect(r.restored).toBe(true);
  });

  test('autoJustify reads data-kashida-* options and picks up and releases added paragraphs', async ({
    page,
  }) => {
    const r = await page.evaluate(
      async ({ autoPath, sample }) => {
        const { autoJustify } = await import(autoPath);
        const box = document.createElement('section');
        box.innerHTML =
          `<p data-kashida dir="rtl" style="width:300px;font:18px/1.9 serif">${sample}</p>` +
          `<p data-kashida data-kashida-max-width="0" data-kashida-mode="single-dom" dir="rtl" style="width:300px;font:18px/1.9 serif">${sample}</p>`;
        document.body.prepend(box);
        const handle = autoJustify({ root: box, lazy: false });
        const [a, b] = Array.from(box.querySelectorAll('p'));
        const stretched = (el: Element) =>
          handle.controllers.get(el).getLastLayout().reduce(
            (n: number, l: any) => n + l.selectedOptions.filter(Boolean).length,
            0
          );
        const first = { count: handle.controllers.size, a: stretched(a!), b: stretched(b!) };
        const bIsSingle = !b!.querySelector('[data-kashida-root]');

        const added = document.createElement('div');
        added.innerHTML = `<p data-kashida dir="rtl" style="width:300px;font:18px/1.9 serif">${sample}</p>`;
        box.appendChild(added);
        await new Promise((res) => setTimeout(res, 50));
        const afterAdd = handle.controllers.size;
        const addedJustified = !!added.querySelector('[data-kashida-root]');
        added.remove();
        await new Promise((res) => setTimeout(res, 50));
        const afterRemove = handle.controllers.size;
        handle.stop();
        const restored = a!.innerHTML === sample;
        box.remove();
        return { first, bIsSingle, afterAdd, addedJustified, afterRemove, restored };
      },
      { autoPath: src('auto.ts'), sample: SAMPLE }
    );
    expect(r.first.count).toBe(2);
    expect(r.first.a).toBeGreaterThan(0);
    expect(r.first.b).toBe(0);
    expect(r.bIsSingle).toBe(true);
    expect(r.afterAdd).toBe(3);
    expect(r.addedJustified).toBe(true);
    expect(r.afterRemove).toBe(2);
    expect(r.restored).toBe(true);
  });

  test('<kashida-text> justifies in its shadow root and follows light-DOM and attribute changes', async ({
    page,
  }) => {
    const r = await page.evaluate(
      async ({ elementPath, sample }) => {
        await import(elementPath);
        const el = document.createElement('kashida-text');
        el.setAttribute('dir', 'rtl');
        el.style.cssText = 'width:300px;font:18px/1.9 serif';
        el.textContent = sample;
        document.body.prepend(el);
        const shadowText = () => el.shadowRoot!.querySelector('[part="text"]')!;
        const visual = () => shadowText().querySelector('[data-kashida-visual]')?.textContent ?? '';
        const lightUntouched = el.childNodes.length === 1 && el.textContent === sample;
        const styledInShadow = !!el.shadowRoot!.querySelector('style[data-kashida-styles]');
        const interactive = shadowText().querySelector('[data-kashida-interactive]')!;
        const transparent = getComputedStyle(interactive).color;
        const hadTatweel = visual().includes('ـ');

        // A framework updating the text node in place
        (el.firstChild as Text).data = sample.split(' ').slice(0, 12).join(' ');
        await new Promise((res) => setTimeout(res, 20));
        const followedText = (el.controller!.getLastLayout().flatMap((l: any) => l.words).length);

        el.setAttribute('max-width', '0');
        const noKashidaAfterAttr = !visual().includes('ـ');
        el.remove();
        const releasedOnRemove = el.controller === null;
        return { lightUntouched, styledInShadow, transparent, hadTatweel, followedText, noKashidaAfterAttr, releasedOnRemove };
      },
      { elementPath: src('element.ts'), sample: SAMPLE }
    );
    expect(r.lightUntouched).toBe(true);
    expect(r.styledInShadow).toBe(true);
    expect(r.transparent).toBe('rgba(0, 0, 0, 0)');
    expect(r.hadTatweel).toBe(true);
    expect(r.followedText).toBe(12);
    expect(r.noKashidaAfterAttr).toBe(true);
    expect(r.releasedOnRemove).toBe(true);
  });

  test('auto.global.js exposes window.KashidaJustify and starts from its script attributes', async ({
    page,
  }) => {
    await page.evaluate((sample) => {
      const p = document.createElement('p');
      p.id = 'cdn-p';
      p.dir = 'rtl';
      p.setAttribute('data-cdn', '');
      p.style.cssText = 'width:300px;font:18px/1.9 serif';
      p.textContent = sample;
      document.body.prepend(p);
    }, SAMPLE);
    const r = await page.evaluate(async (url) => {
      await new Promise<void>((res, rej) => {
        const s = document.createElement('script');
        s.src = url;
        s.setAttribute('data-selector', '[data-cdn]');
        s.setAttribute('data-kashida-lazy', 'false');
        s.onload = () => res();
        s.onerror = () => rej(new Error('load failed'));
        document.head.appendChild(s);
      });
      const kj = (window as any).KashidaJustify;
      const p = document.getElementById('cdn-p')!;
      return {
        api: typeof kj?.justify === 'function' && typeof kj?.autoJustify === 'function',
        element: !!customElements.get('kashida-text'),
        justified: !!p.querySelector('[data-kashida-root]'),
      };
    }, `/@fs${process.cwd()}/dist/auto.global.js`);
    expect(r.api).toBe(true);
    expect(r.element).toBe(true);
    expect(r.justified).toBe(true);
  });
});
