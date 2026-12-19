import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const AR =
  'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات';

test('the extension takes over justified Arabic paragraphs only, follows the page, and restores it', async ({
  page,
}) => {
  await page.goto('/');
  const r = await page.evaluate(
    async ({ justifierPath, ar }) => {
      const { startSiteJustifier } = await import(justifierPath);
      const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
      document.body.innerHTML = `
        <main dir="rtl" style="width:420px;font:18px/1.9 serif">
          <h1 id="heading" style="text-align:justify;font-size:28px">تأملات في حكاية التراث العربي الشعبي الأصيل</h1>
          <h1 id="singleLineHeading" style="text-align:justify;font-size:18px">ضبط السطر بالكشيدة العربية</h1>
          <h1 id="shortHeading" style="text-align:justify;font-size:28px">الأخبار اليوم</h1>
          <h1 id="centeredHeading" style="text-align:center;font-size:28px">تأملات في حكاية التراث العربي الشعبي الأصيل</h1>
          <h2 id="subHeading" style="text-align:justify;font-size:28px">تأملات في حكاية التراث العربي الشعبي الأصيل</h2>
          <p id="justified" style="text-align:justify">${ar}</p>
          <p id="right" style="text-align:right">${ar}</p>
          <p id="short" style="text-align:justify">نص قصير</p>
          <p id="latin" dir="ltr" style="text-align:justify">${'Latin running text that is long enough. '.repeat(4)}</p>
          <div contenteditable="true"><p id="editable" style="text-align:justify">${ar}</p></div>
          <p id="code" style="text-align:justify">${ar} <code>x = 1</code></p>
          <p id="hidden" style="text-align:justify">${ar} <span style="display:none">مخفي</span></p>
          <p id="inline" style="text-align:justify"><a href="#a">${ar.slice(0, 40)}</a> <strong>${ar.slice(40)}</strong></p>
          <div id="wrapper" style="text-align:justify"><p id="inner1">${ar}</p><p id="inner2">${ar}</p></div>
          <p id="growing" style="text-align:justify">بداية</p>
          <section style="display:flow-root"><div style="float:left;width:120px;height:200px"></div><p id="floated" style="text-align:justify">${ar}</p></section>
          <section style="display:flow-root"><div style="float:left;width:120px;height:10px"></div><div style="clear:both"></div><p id="cleared" style="text-align:justify">${ar}</p></section>
        </main>`;
      const before = new Map(
        [...document.querySelectorAll<HTMLElement>('[id]')].map((el) => [el.id, el.innerHTML])
      );
      const taken = () =>
        [...document.querySelectorAll<HTMLElement>('[id]')]
          // A C-DOM paragraph holds the library's layers as its own child
          .filter((el) => el.querySelector(':scope > [data-kashida-root]'))
          .map((el) => el.id)
          .sort();

      const site = startSiteJustifier(document, { mode: 'c-dom', stretchStyle: 'compact', hangingPunctuation: true, includeStart: false });
      document.getElementById('cleared')!.scrollIntoView();
      await wait(150);
      const initial = { taken: taken(), count: site.count };

      // Added later, and an existing paragraph growing into a qualifying one
      const added = document.createElement('p');
      added.id = 'added';
      added.style.textAlign = 'justify';
      added.textContent = ar;
      before.set('added', added.innerHTML);
      document.querySelector('main')!.append(added);
      (document.getElementById('growing')!.firstChild as Text).appendData(' ' + ar);
      before.set('growing', document.getElementById('growing')!.innerHTML);
      await wait(300);
      // Lazy: a paragraph is laid out once it comes near the viewport
      added.scrollIntoView();
      await wait(300);
      const later = { taken: taken(), count: site.count };

      // Removed by the page: forgotten
      document.getElementById('justified')!.remove();
      document.getElementById('inner1')!.append(document.createTextNode(''));
      await wait(300);
      const afterRemove = site.count;

      site.stop();
      const restored = [...before.entries()].every(([id, html]) => {
        const el = document.getElementById(id);
        return !el || el.innerHTML === html;
      });

      document.getElementById('right')!.scrollIntoView();
      const withStart = startSiteJustifier(document, { mode: 'single-dom', stretchStyle: 'expansive', hangingPunctuation: false, alternates: true, includeStart: true });
      await wait(50);
      // Single-DOM rewrites the paragraph in place
      const startTaken = document.getElementById('right')!.innerHTML !== before.get('right');
      const centeredTaken = document.getElementById('centeredHeading')!.innerHTML !== before.get('centeredHeading');
      withStart.stop();
      const startRestored = document.getElementById('right')!.innerHTML === before.get('right');
      return { initial, later, afterRemove, restored, startTaken, centeredTaken, startRestored };
    },
    { justifierPath: `/@fs${process.cwd()}/extension/src/site-justifier.ts`, ar: AR }
  );

  expect(r.initial.taken).toEqual(['cleared', 'heading', 'inline', 'inner1', 'inner2', 'justified']);
  expect(r.initial.count).toBe(6);
  expect(r.later.taken).toEqual(['added', 'cleared', 'growing', 'heading', 'inline', 'inner1', 'inner2', 'justified']);
  expect(r.later.count).toBe(8);
  expect(r.afterRemove).toBe(7);
  expect(r.restored).toBe(true);
  expect(r.startTaken).toBe(true);
  expect(r.centeredTaken).toBe(false);
  expect(r.startRestored).toBe(true);
});
