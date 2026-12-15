import { expect, test } from '@playwright/test';

// Node global available in the Playwright runner (the project has no @types/node)
declare const process: { cwd(): string };

const TEXT =
  'قال الخطاط: «إن الحرف العربي بناء، والسطر عمارة.» ثم أضاف: «الكشيدة تمد الوصلات، فلا تتسع الفراغات، ولا تضيق الكلمات.» وفي الكتب القديمة، كما في المصاحف، تمتد الحروف بعناية؛ فيستقيم الهامش، ويهدأ النظر. «وللسطر حق» كما يقولون، و«للفقرة ميزان».';

interface Row {
  key: string;
  solver: string;
  rendered: string;
  hung: number;
  /** Per justified line: [solver hang, how far the ink passes the content edge] */
  ends: Array<[number, number]>;
  starts: Array<[number, number]>;
  maxHang: number;
  spacers: number;
}

async function sweep(
  page: import('@playwright/test').Page,
  mode: 'c-dom' | 'single-dom',
  wrapperCss: string,
  options: Record<string, unknown> = {},
  text = TEXT
): Promise<Row[]> {
  await page.goto('/');
  return page.evaluate(
    async ({ observerPath, text, mode, wrapperCss, options }) => {
      const { justify } = await import(observerPath);
      const rows: Row[] = [];
      for (let width = 210; width <= 430; width += 22) {
        const wrap = document.createElement('div');
        wrap.style.cssText = wrapperCss;
        const p = document.createElement('p');
        p.dir = 'rtl';
        p.style.cssText = `width:${width}px;font:18px/1.8 serif;margin:0`;
        p.textContent = text;
        wrap.appendChild(p);
        document.body.prepend(wrap);
        const c = justify(p, { lazy: false, mode, ...options });
        const lines = c.getLastLayout();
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
        const rendered: { count: number; left: number; right: number }[] = [];
        let lastTop: number | null = null;
        for (const m of full.matchAll(/[^ ]+/g)) {
          const r = document.createRange();
          r.setStart(...at(m.index!));
          r.setEnd(...at(m.index! + m[0].length));
          const rect = r.getBoundingClientRect();
          // Words holding «» or stops may come from a fallback font with other ascents:
          // group by vertical centre, against half the 32px line height
          const mid = rect.top + rect.height / 2;
          if (lastTop === null || Math.abs(mid - lastTop) > 12) {
            rendered.push({ count: 0, left: Infinity, right: -Infinity });
            lastTop = mid;
          }
          const line = rendered[rendered.length - 1]!;
          line.count++;
          line.left = Math.min(line.left, rect.left);
          line.right = Math.max(line.right, rect.right);
        }
        const box = p.getBoundingClientRect();
        const ends: Array<[number, number]> = [];
        const starts: Array<[number, number]> = [];
        lines.forEach((l: any, k: number) => {
          const r = rendered[k];
          if (!r) return;
          // RTL: the line starts at the right edge and ends at the left
          starts.push([l.hangStart ?? 0, r.right - box.right]);
          if (!l.isLastLine) ends.push([l.hangEnd ?? 0, box.left - r.left]);
        });
        rows.push({
          key: `${mode}@${width}`,
          solver: lines.map((l: any) => l.words.length).join(','),
          rendered: rendered.map((r) => r.count).join(','),
          hung: lines.filter((l: any) => l.hangEnd || l.hangStart).length,
          ends,
          starts,
          maxHang: Math.max(0, ...lines.map((l: any) => Math.max(l.hangEnd ?? 0, l.hangStart ?? 0))),
          spacers: p.querySelectorAll('[data-kashida-hang]').length,
        });
        c.destroy();
        wrap.remove();
      }
      return rows;
    },
    {
      observerPath: `/@fs${process.cwd()}/src/render/observer.ts`,
      text,
      mode,
      wrapperCss,
      options,
    }
  );
}

for (const mode of ['c-dom', 'single-dom'] as const) {
  test(`${mode}: punctuation hangs past the line edges and the breaks still match`, async ({
    page,
  }) => {
    const rows = await sweep(page, mode, 'padding: 0 30px; width: max-content');
    let hung = 0;
    for (const row of rows) {
      expect(row.rendered, row.key).toBe(row.solver);
      hung += row.hung;
      // The ink passes the content edge by the solver's hang (glyph side bearings aside)
      for (const [hang, past] of row.ends) {
        expect(Math.abs(past - hang), `${row.key} end ${hang}/${past}`).toBeLessThan(2.5);
      }
      for (const [hang, past] of row.starts) {
        expect(Math.abs(past - hang), `${row.key} start ${hang}/${past}`).toBeLessThan(2.5);
      }
    }
    expect(hung).toBeGreaterThan(rows.length);
  });
}

// Latin words between Arabic ones: lines end in a left-to-right word next to lines whose stop
// hangs, and `Knuth–Plass` offers the browser a break after its dash.
const MIXED =
  'وفي بيئة الويب تتجاور العربية مع مصطلحات مثل خوارزمية Knuth–Plass وجداول OpenType ومحرك HarfBuzz، ومع رموز مثل U+0640 وأرقام القياس (1.25em). لذا يقيس المحرك كل عنصر، ويعاير الفروق بين المتصفحات كي يستقر السطر.';

test('c-dom: lines ending in a Latin word reach the edge, and words never break at a dash', async ({
  page,
}) => {
  const rows = await sweep(page, 'c-dom', 'padding: 0 30px; width: max-content', {}, MIXED);
  let hung = 0;
  for (const row of rows) {
    expect(row.rendered, row.key).toBe(row.solver);
    hung += row.hung;
    for (const [hang, past] of row.ends) {
      expect(Math.abs(past - hang), `${row.key} end ${hang}/${past}`).toBeLessThan(2.5);
    }
  }
  expect(hung).toBeGreaterThan(0);
});

test('hanging stays inside the nearest clip, and can be turned off', async ({ page }) => {
  const clipped = await sweep(page, 'c-dom', 'overflow: hidden; width: max-content');
  for (const row of clipped) {
    expect(row.rendered, row.key).toBe(row.solver);
    expect(row.hung, row.key).toBe(0);
    expect(row.spacers, row.key).toBe(0);
  }

  const partial = await sweep(page, 'c-dom', 'overflow: hidden; padding: 0 3px; width: max-content');
  let hung = 0;
  for (const row of partial) {
    expect(row.rendered, row.key).toBe(row.solver);
    expect(row.maxHang, row.key).toBeLessThanOrEqual(3);
    hung += row.hung;
  }
  expect(hung).toBeGreaterThan(0);

  const off = await sweep(page, 'single-dom', 'padding: 0 30px; width: max-content', {
    hangingPunctuation: false,
  });
  for (const row of off) {
    expect(row.rendered, row.key).toBe(row.solver);
    expect(row.hung + row.spacers, row.key).toBe(0);
  }
});
