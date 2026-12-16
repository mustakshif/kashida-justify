import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const TEXT =
  'تتميز الخطوط العربية بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم الكشيدة لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة وجمالها';

for (const mode of ['c-dom', 'single-dom'] as const) {
  test(`${mode}: the browser keeps the solver's breaks under text-wrap: pretty and balance`, async ({
    page,
  }) => {
    await page.goto('/');
    const rows = await page.evaluate(
      async ({ observerPath, text, mode }) => {
        const { justify } = await import(observerPath);
        const out: string[] = [];
        for (const wrap of ['pretty', 'balance']) {
          if (!CSS.supports('text-wrap', wrap)) continue;
          for (const width of [230, 300, 370]) {
            const p = document.createElement('p');
            p.dir = 'rtl';
            p.style.cssText = `width:${width}px;font:18px/1.8 serif;text-wrap:${wrap}`;
            p.textContent = text;
            document.body.prepend(p);
            const c = justify(p, { lazy: false, mode });
            const solver = c.getLastLayout().map((l: any) => l.words.length).join(',');
            // Rendered lines of the visible text: words grouped by their line box
            const layer = (p.querySelector('[data-kashida-visual]') ?? p) as HTMLElement;
            const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
            const nodes: { n: Text; s: number }[] = [];
            let full = '';
            for (let n; (n = walker.nextNode() as Text | null); ) {
              nodes.push({ n, s: full.length });
              full += n.data;
            }
            const at = (o: number): [Text, number] => {
              let k = nodes.length - 1;
              while (k > 0 && nodes[k]!.s > o) k--;
              return [nodes[k]!.n, o - nodes[k]!.s];
            };
            const counts: number[] = [];
            let last: number | null = null;
            for (const m of full.matchAll(/[^ ]+/g)) {
              const r = document.createRange();
              r.setStart(...at(m.index!));
              r.setEnd(...at(m.index! + m[0].length));
              const top = r.getClientRects()[0]!.top;
              if (last === null || Math.abs(top - last) > 4) {
                counts.push(0);
                last = top;
              }
              counts[counts.length - 1]!++;
            }
            out.push(`${wrap}@${width}: ${solver} | ${counts.join(',')}`);
            c.destroy();
            const restored = p.style.getPropertyValue('text-wrap');
            if (!restored.includes(wrap)) out.push(`${wrap}@${width}: not restored (${restored})`);
            p.remove();
          }
        }
        return out;
      },
      { observerPath: `/@fs${process.cwd()}/src/render/observer.ts`, text: TEXT, mode }
    );
    for (const row of rows) {
      const [solver, rendered] = row.split(': ')[1]!.split(' | ');
      expect(rendered, row).toBe(solver);
    }
  });
}
