import { justify, type JustifyController, type JustifyOptions } from '../src/index';

type Rhythm = 'compact' | 'expansive';

interface Pairing {
  key: string;
  label: string;
  /** Arabic face first; the Latin face covers Latin runs inside the Arabic paragraphs */
  ar: string;
  latin: string;
  latinName: string;
  arName: string;
  /** Sizes matched by eye so the Arabic and Latin colour (grey value) agree */
  size: number;
  lineHeight: number;
  alternates?: string[];
}

const PAIRINGS: Pairing[] = [
  {
    key: 'bulaq',
    label: 'Bulaq Classical',
    arName: 'Amiri',
    latinName: 'EB Garamond',
    ar: "'Amiri', 'EB Garamond', serif",
    latin: "'EB Garamond', Georgia, serif",
    size: 21,
    lineHeight: 2.05,
  },
  {
    key: 'ruqah',
    label: 'Calligraphic Ruqʿah',
    arName: 'Aref Ruqaa',
    latinName: 'Cormorant Garamond',
    ar: "'Aref Ruqaa', 'Cormorant Garamond', serif",
    latin: "'Cormorant Garamond', Georgia, serif",
    size: 22,
    lineHeight: 2.1,
    alternates: ['jalt', 'cswh', 'salt'],
  },
  {
    key: 'handicrafts',
    label: 'The Year of Handicrafts',
    arName: 'The Year of Handicrafts',
    latinName: 'Source Serif 4',
    ar: "'theyearofhandicrafts', 'Source Serif 4', serif",
    latin: "'Source Serif 4', Georgia, serif",
    size: 19,
    lineHeight: 2.1,
    // ss01 reshapes final and kaf strokes; salt adds those of ain and meem; ss02 is ain and meem alone
    alternates: ['ss01', 'salt', 'ss02'],
  },
  {
    key: 'geometric',
    label: 'Geometric UI',
    arName: 'IBM Plex Sans Arabic',
    latinName: 'IBM Plex Sans',
    ar: "'IBM Plex Sans Arabic', 'IBM Plex Sans', sans-serif",
    latin: "'IBM Plex Sans', system-ui, sans-serif",
    size: 18,
    lineHeight: 2,
    // ss06: the geometric kaf of the logo, far wider than the default one. Google Fonts strips
    // it from its Arabic subset, so this face loads IBM's own build (style.css)
    alternates: ['ss06'],
  },
];

const MEASURE_MIN = 260;
const MEASURE_MAX = 620;

const root = document.documentElement;
// The title follows the same alignment as the body
const paragraphs = [...document.querySelectorAll<HTMLElement>('.title h1, .ar')];
const body = document.getElementById('body')!;
const pairingBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-pairing]')];
const hangingBtn = document.getElementById('hanging') as HTMLButtonElement;
const altsBtn = document.getElementById('markAlts') as HTMLButtonElement;
const xrayBtn = document.getElementById('xray') as HTMLButtonElement;
const modeBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-mode]')];

const state = {
  measure: 460,
  pairing: PAIRINGS[0]!,
  rhythm: 'compact' as Rhythm,
  native: false,
  hanging: true,
  xray: false,
  markAlts: false,
};

let controllers: JustifyController[] = [];
let mountToken = 0;

function options(): JustifyOptions {
  return {
    stretchStyle: state.rhythm,
    hangingPunctuation: state.hanging,
    alternateFeatures: state.pairing.alternates,
    maxAlternatesPerLine: state.pairing.alternates ? 1 : undefined,
    // Width changes go through the library's own ResizeObserver; this marks when its frame's
    // work ends, so the page can time it (below)
    onLayout: () => {
      lastCommit = performance.now();
    },
  };
}

/** Justifies every paragraph once the pairing's faces are in, so the first measurement is real. */
async function mount(): Promise<void> {
  const token = ++mountToken;
  unmount();
  if (state.native) return;
  const p = state.pairing;
  try {
    await Promise.all([
      document.fonts.load(`${p.size}px ${p.ar}`, 'الكشيدة'),
      document.fonts.load(`${p.size}px ${p.latin}`, 'OpenType'),
      document.fonts.load(`${p.size}px ${p.ar}`, 'OpenType'),
    ]);
  } catch {
    // Offline or blocked fonts: justify against whatever face renders
  }
  if (token !== mountToken || state.native) return;
  controllers = paragraphs.map((el) => justify(el, options()));
  timed(() => controllers.forEach((c) => c.relayout()));
}

/* ── Live figures in note 03: the column's width and the time to set the page ── */

const liveWidth = document.getElementById('liveWidth')!;
const liveMs = document.getElementById('liveMs')!;
const firstAr = document.querySelector<HTMLElement>('.ar')!;

function showFigures(ms: number): void {
  liveWidth.textContent = `${Math.round(firstAr.getBoundingClientRect().width)} px`;
  // Plain CSS modes: the browser sets the text, there is nothing of ours to time
  liveMs.textContent = controllers.length ? `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms` : '— ms';
}

/** Runs a synchronous relayout of the whole page and reports how long it took. */
function timed(run: () => void): void {
  const t0 = performance.now();
  run();
  showFigures(performance.now() - t0);
}

// When the last paragraph was committed (set from onLayout)
let lastCommit = 0;
let lastWidth = 0;
// Created before the library's shared ResizeObserver (the first justify() waits for fonts),
// so on a width change this one runs first, and the frame it requests runs just before the
// library's relayout of every paragraph in that next frame.
new ResizeObserver(() => {
  const w = firstAr.getBoundingClientRect().width;
  // Our own relayouts change the height; only a new width counts
  if (Math.abs(w - lastWidth) < 0.5) return;
  lastWidth = w;
  if (!controllers.length) return showFigures(0);
  requestAnimationFrame(() => {
    const start = performance.now();
    // A task after this frame: the library's frame callback has run by then
    setTimeout(() => {
      if (lastCommit > start) showFigures(lastCommit - start);
    });
  });
}).observe(firstAr);

function unmount(): void {
  controllers.forEach((c) => c.destroy());
  controllers = [];
}

/* ── Measure: the leading hairline is the only handle ───── */

/** The widest measure the window leaves room for beside the marginalia. */
function maxMeasure(): number {
  const body = document.getElementById('body')!;
  const css = getComputedStyle(root);
  const wide = matchMedia('(min-width: 901px)').matches;
  const room = wide
    ? body.clientWidth - parseFloat(css.getPropertyValue('--note-min')) - parseFloat(css.getPropertyValue('--gutter'))
    : body.clientWidth;
  return Math.max(MEASURE_MIN, Math.min(MEASURE_MAX, Math.floor(room)));
}

function setMeasure(px: number): void {
  state.measure = Math.round(Math.min(maxMeasure(), Math.max(MEASURE_MIN, px)));
  root.style.setProperty('--measure', `${state.measure}px`);
  for (const rail of rails) {
    rail.setAttribute('aria-valuenow', String(state.measure));
    rail.setAttribute('aria-valuetext', `${state.measure} pixels`);
  }
  // The ResizeObserver on the first paragraph (below) re-lays out the page, timed
}

const rails = [...document.querySelectorAll<HTMLElement>('.rail')];

// The rule under the subtitle sticks at the bar's lower edge; once it docks there the bar
// takes the paper colour and the mark shrinks, the rule now being the bar's own border
const titleRule = document.getElementById('titleRule')!;
const bar = document.querySelector<HTMLElement>('.bar')!;
let dockQueued = false;
const syncDocked = (): void => {
  dockQueued = false;
  const docked = titleRule.getBoundingClientRect().top <= bar.getBoundingClientRect().bottom + 0.5;
  root.classList.toggle('docked', docked);
};
window.addEventListener(
  'scroll',
  () => {
    if (dockQueued) return;
    dockQueued = true;
    requestAnimationFrame(syncDocked);
  },
  { passive: true }
);
window.addEventListener('resize', syncDocked);
syncDocked();

// The hairline belongs to the specimen, not the colophon: stop it on the colophon's top rule
const colophonRule = document.getElementById('colophonRule')!;
const placeRailsEnd = (): void => {
  const end = colophonRule.getBoundingClientRect().top + window.scrollY;
  root.style.setProperty('--rails-end', `${Math.round(end)}px`);
};
new ResizeObserver(placeRailsEnd).observe(document.getElementById('sheet')!);
for (const rail of rails) {
  rail.setAttribute('aria-valuemin', String(MEASURE_MIN));
  rail.setAttribute('aria-valuemax', String(MEASURE_MAX));
  // Keyboard: moving the leading (left) edge left widens the column
  rail.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 40 : 10;
    if (e.key === 'ArrowLeft') setMeasure(state.measure + step);
    else if (e.key === 'ArrowRight') setMeasure(state.measure - step);
    else return;
    e.preventDefault();
  });
}
/** Ends the drag in progress, if any. */
let endDrag: (() => void) | null = null;

for (const rail of rails) {
  rail.addEventListener('pointerdown', (e) => {
    // Primary button only: a right click opens a context menu that swallows the pointerup
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    endDrag?.();
    // Relative to where the drag began, so grabbing the wide hit area off the line never jumps
    const startX = e.clientX;
    // Start from the rendered width: the grid may have narrowed the column below --measure
    const startMeasure = Math.min(state.measure, maxMeasure());
    const id = e.pointerId;
    const listeners = new AbortController();
    const opts = { signal: listeners.signal };
    const end = (): void => {
      listeners.abort();
      document.body.classList.remove('is-dragging');
      if (rail.hasPointerCapture(id)) rail.releasePointerCapture(id);
      endDrag = null;
    };
    endDrag = end;
    document.body.classList.add('is-dragging');
    rail.setPointerCapture(id);
    rail.addEventListener(
      'pointermove',
      (ev) => {
        if (ev.pointerId !== id) return;
        // The button came up without a pointerup reaching us
        if ((ev.buttons & 1) === 0) return end();
        // Notes and text are centred as one block, so the hairline moves half as far as
        // the measure changes: twice the pointer's travel keeps the line under the pointer
        setMeasure(startMeasure - 2 * (ev.clientX - startX));
      },
      opts
    );
    // Any way the drag can stop: release, cancel, capture lost (window switch, capture
    // stolen), or the window losing focus mid-drag
    rail.addEventListener('pointerup', end, opts);
    rail.addEventListener('pointercancel', end, opts);
    rail.addEventListener('lostpointercapture', end, opts);
    window.addEventListener('blur', end, opts);
  });
}

/* ── Pairing ────────────────────────────────────────────── */

// The inline words in note 03 name the pairing briefly; the tooltip gives the faces
for (const btn of pairingBtns) {
  const p = PAIRINGS.find((x) => x.key === btn.dataset.pairing);
  if (p) btn.title = `${p.label}: ${p.arName} & ${p.latinName}`;
}

function applyPairing(): void {
  const p = state.pairing;
  root.style.setProperty('--ar', p.ar);
  root.style.setProperty('--latin', p.latin);
  root.style.setProperty('--ar-size', `${p.size}px`);
  root.style.setProperty('--ar-lh', String(p.lineHeight));
  document.getElementById('imprintFonts')!.textContent = `${p.arName} & ${p.latinName}`;
}

for (const btn of pairingBtns) {
  btn.addEventListener('click', () => {
    const next = PAIRINGS.find((p) => p.key === btn.dataset.pairing) ?? PAIRINGS[0]!;
    if (next === state.pairing) return;
    state.pairing = next;
    pairingBtns.forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
    applyPairing();
    syncAltsBtn();
    renderCode();
    void mount();
  });
}

/* ── Alignment: the four words in note 01 (CSS justify, CSS right, compact, expansive) ── */

for (const btn of modeBtns) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode as 'start' | 'justify' | Rhythm;
    modeBtns.forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
    const wasNative = state.native;
    // The two CSS modes unmount the library: plain text-align: start or justify
    state.native = mode === 'start' || mode === 'justify';
    root.classList.toggle('align-start', mode === 'start');
    root.classList.toggle('native', state.native);
    if (mode === 'compact' || mode === 'expansive') state.rhythm = mode;
    // Native unmounts the library in place; the controls that only act on it rest meanwhile
    for (const b of [xrayBtn, hangingBtn]) {
      b.disabled = state.native;
      b.title = state.native
        ? 'Acts on kashida-justify: choose compact or expansive'
        : (b.dataset.title ?? '');
    }
    root.classList.toggle('xray', state.xray && !state.native);
    syncAltsBtn();
    if (state.native) {
      if (!wasNative) void mount();
    } else if (wasNative) void mount();
    else timed(() => controllers.forEach((c) => c.update(options())));
    if (state.native) timed(() => {});
    renderCode();
  });
}

// Shortcuts: each keyword's initial, underlined solid (J, R, C, E for the modes, X for X-Ray)
const SHORTCUTS = new Map<string, HTMLButtonElement>(
  (
    [
      ['j', '[data-mode="justify"]'],
      ['r', '[data-mode="start"]'],
      ['c', '[data-mode="compact"]'],
      ['e', '[data-mode="expansive"]'],
      ['x', '#xray'],
    ] as const
  ).map(([key, sel]) => [key, document.querySelector<HTMLButtonElement>(sel)!])
);
for (const [key, btn] of SHORTCUTS) {
  btn.setAttribute('aria-keyshortcuts', key.toUpperCase());
  btn.dataset.title = `${btn.title ? `${btn.title} · ` : ''}Shortcut: ${key.toUpperCase()}`;
  btn.title = btn.dataset.title;
  const word = btn.textContent ?? '';
  const first = document.createElement('span');
  first.className = 'kw-key';
  first.textContent = word.slice(0, 1);
  const rest = document.createElement('span');
  rest.className = 'kw-rest';
  rest.textContent = word.slice(1);
  btn.replaceChildren(first, rest);
}
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const t = e.target as HTMLElement;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  // A disabled button ignores click(), so X does nothing under plain CSS, like the word
  SHORTCUTS.get(e.key.toLowerCase())?.click();
});

/* ── Hanging punctuation and X-Ray ─────────────────────── */

hangingBtn.addEventListener('click', () => {
  state.hanging = !state.hanging;
  hangingBtn.setAttribute('aria-checked', String(state.hanging));
  timed(() => controllers.forEach((c) => c.update(options())));
  renderCode();
});

xrayBtn.addEventListener('click', () => {
  state.xray = !state.xray;
  xrayBtn.setAttribute('aria-checked', String(state.xray));
  root.classList.toggle('xray', state.xray && !state.native);
});

/* ── Marking alternates: tint the words the layout set in an alternate ── */

/** Usable only where the library picks alternates: a kashida mode and a face that has them. */
function syncAltsBtn(): void {
  const usable = !state.native && !!state.pairing.alternates;
  altsBtn.disabled = !usable;
  altsBtn.title = usable
    ? ''
    : state.native
      ? 'Acts on kashida-justify: choose compact or expansive'
      : `${state.pairing.arName} is set with Kashida alone`;
  root.classList.toggle('mark-alts', state.markAlts && usable);
}

altsBtn.addEventListener('click', () => {
  state.markAlts = !state.markAlts;
  altsBtn.setAttribute('aria-checked', String(state.markAlts));
  syncAltsBtn();
});

/* ── Selection proof: what the clipboard would get ─────── */

const proof = document.getElementById('proof')!;
const proofText = document.getElementById('proofText')!;
const proofMeta = document.getElementById('proofMeta')!;

const sheet = document.getElementById('sheet')!;

document.addEventListener('selectionchange', () => {
  const sel = document.getSelection();
  const text = sel?.toString() ?? '';
  const inBody = !!sel && sel.rangeCount > 0 && sheet.contains(sel.getRangeAt(0).commonAncestorContainer);
  if (!inBody || text.trim().length === 0) {
    proof.hidden = true;
    return;
  }
  const tatweels = (text.match(/ـ/g) ?? []).length;
  const clean = text.replace(/\s+/g, ' ').trim();
  proofText.textContent = clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
  proofMeta.textContent =
    tatweels === 0 ? 'Clean text · 0 × U+0640' : `${tatweels} × U+0640 in selection`;
  proof.hidden = false;
});

/* ── Colophon code, in step with the controls ──────────── */

type Tab = 'script' | 'esm' | 'element';
let tab: Tab = 'script';
const codeEl = document.getElementById('code')!;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function snippet(): string {
  const expansive = state.rhythm === 'expansive';
  const alts = state.pairing.alternates;
  if (tab === 'script') {
    const attrs = [
      'dir="rtl"',
      'data-kashida',
      expansive ? 'data-kashida-stretch="expansive"' : '',
      state.hanging ? '' : 'data-kashida-hanging="false"',
      alts ? `data-kashida-alternates="${alts.join(' ')}"` : '',
    ].filter(Boolean);
    return [
      '<script src="https://cdn.jsdelivr.net/npm/kashida-justify@0.1.0/dist/auto.global.js" defer></script>',
      '',
      `<p ${attrs.join(' ')}>…</p>`,
    ].join('\n');
  }
  if (tab === 'esm') {
    const opts: string[] = [];
    if (expansive) opts.push("stretchStyle: 'expansive'");
    if (!state.hanging) opts.push('hangingPunctuation: false');
    if (alts) opts.push(`alternateFeatures: [${alts.map((a) => `'${a}'`).join(', ')}]`);
    return [
      "import { justifyAll } from 'kashida-justify';",
      '',
      `justifyAll('p[dir=rtl]'${opts.length ? `, { ${opts.join(', ')} }` : ''});`,
    ].join('\n');
  }
  const attrs = [
    expansive ? 'stretch="expansive"' : '',
    state.hanging ? '' : 'hanging="false"',
    alts ? `alternates="${alts.join(' ')}"` : '']
    .filter(Boolean)
    .join(' ');
  return [
    "import 'kashida-justify/element';",
    '',
    `<kashida-text${attrs ? ' ' + attrs : ''}>…</kashida-text>`,
  ].join('\n');
}

function renderCode(): void {
  codeEl.innerHTML = esc(snippet());
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
  btn.addEventListener('click', () => {
    tab = btn.dataset.tab as Tab;
    document
      .querySelectorAll('[data-tab]')
      .forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
    renderCode();
  });
}

const copyBtn = document.getElementById('copyCode')!;
copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(snippet());
    copyBtn.textContent = 'Copied';
  } catch {
    copyBtn.textContent = 'Select & copy';
  }
  setTimeout(() => (copyBtn.textContent = 'Copy'), 1400);
});

/* ── Theme ──────────────────────────────────────────────── */

document.getElementById('themeToggle')!.addEventListener('click', () => {
  const dark =
    root.dataset.theme === 'dark' ||
    (!root.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'light' : 'dark';
  try {
    localStorage.setItem('kj-theme', root.dataset.theme);
  } catch {}
});

/* ── Start ──────────────────────────────────────────────── */

applyPairing();
syncAltsBtn();
setMeasure(Math.min(460, Math.floor(body.clientWidth)));
renderCode();
void mount();
