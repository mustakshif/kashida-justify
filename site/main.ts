import { justify, justifyAll, relayoutAll, type JustifyController, type JustifyOptions } from '../src/index';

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
  /** A Google Fonts face picked in the type slip, not one of the four set pairings */
  custom?: boolean;
  /**
   * false: no U+0640. Nastaʿlīq joins on a sloping baseline, so the flat tatweel never meets
   * the letters; the hand lengthens words with its own long forms (jalt) instead.
   */
  tatweel?: boolean;
}

/* ── The type slip: Arabic faces from Google Fonts, grouped by hand ─────── */

type Genre = 'naskh' | 'sans' | 'nastaliq';

/**
 * Optical baselines per hand: Arabic faces differ widely in apparent size at one px value,
 * so each hand brings its own size, leading and Latin partner (all three partners are
 * already loaded by the page).
 */
const GENRES: Record<Genre, Pick<Pairing, 'size' | 'lineHeight' | 'latin' | 'latinName' | 'tatweel'>> = {
  naskh: { size: 21, lineHeight: 2.1, latin: "'Source Serif 4', Georgia, serif", latinName: 'Source Serif 4' },
  sans: { size: 18.5, lineHeight: 2, latin: "'IBM Plex Sans', system-ui, sans-serif", latinName: 'IBM Plex Sans' },
  nastaliq: {
    size: 21,
    lineHeight: 2.45,
    latin: "'Cormorant Garamond', Georgia, serif",
    latinName: 'Cormorant Garamond',
    tatweel: false,
  },
};

interface Face {
  family: string;
  genre: Genre;
}

/*
 * Loaded through Google Fonts' CSS API. Its Arabic subsets keep jalt but drop salt and every
 * ssXX; checked against the full files, no listed face loses an alternate this text could use
 * (the SIL faces' salt only redraws U+06DD, Alkalami's widen a letter by under 1px), so the
 * smaller subsets cost nothing here.
 */
const FACE_GROUPS: Array<{ label: string; faces: Face[] }> = (
  [
    ['Naskh & Book', 'naskh', ['Noto Naskh Arabic', 'Scheherazade New', 'Markazi Text', 'Lateef', 'Harmattan', 'Alkalami']],
    ['Kufi & Sans', 'sans', ['Cairo', 'Readex Pro', 'Reem Kufi', 'Kufam', 'Qahiri', 'Tajawal', 'Vazirmatn', 'Noto Kufi Arabic', 'Almarai']],
    ['Ruqʿah, Nastaʿlīq & Display', 'nastaliq', ['Noto Nastaliq Urdu', 'Gulzar']],
  ] as const
).map(([label, genre, families]) => ({
  label,
  faces: families.map((family) => ({ family, genre: genre as Genre })),
}));
// Display faces of the third group sit at the Naskh baseline, not the Nastaʿlīq one
FACE_GROUPS[2]!.faces.push(
  ...['Mirza', 'Rakkas', 'El Messiri'].map((family) => ({ family, genre: 'naskh' as const }))
);
/** Faces named in the search box and found on Google Fonts, kept for the visit */
const addedFaces: Face[] = [];

/**
 * Alternates offered to any picked face. The library keeps only those that widen a word
 * in this face (by more than 1.5px), so a face without them is set with Kashida alone.
 */
const ANY_FACE_ALTERNATES = ['jalt', 'cswh', 'swsh', 'salt'];

function facePairing(face: Face): Pairing {
  const g = GENRES[face.genre];
  return {
    key: `gf:${face.family}`,
    label: face.family,
    arName: face.family,
    ar: `'${face.family}', ${g.latin}`,
    ...g,
    alternates: ANY_FACE_ALTERNATES,
    custom: true,
  };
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
    key: 'editorial',
    label: 'Modern Editorial',
    arName: 'Alyamama',
    latinName: 'Source Serif 4',
    ar: "'Alyamama', 'Source Serif 4', serif",
    latin: "'Source Serif 4', Georgia, serif",
    size: 19,
    lineHeight: 2.1,
    // No alternates: Alyamama's aalt only names the positional forms, and dlig holds a few
    // ligatures, so like Bulaq it is set with Kashida alone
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

const MEASURE_MIN = 220;
const MEASURE_MAX = 620;

const root = document.documentElement;
// The title follows the same alignment as the body
const titleEl = document.querySelector<HTMLElement>('.title h1')!;
const bodyParagraphs = [...document.querySelectorAll<HTMLElement>('.ar')];
const body = document.getElementById('body')!;
const pairingBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-pairing]')];
const hangingBtn = document.getElementById('hanging') as HTMLButtonElement;
const altsBtn = document.getElementById('markAlts') as HTMLButtonElement;
const altsTail = document.getElementById('altsTail')!;
const faceTrigger = document.getElementById('faceTrigger') as HTMLButtonElement;
const faceLabel = document.getElementById('faceLabel')!;
const xrayBtn = document.getElementById('xray') as HTMLButtonElement;
const modeBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-mode]')];

const state = {
  measure: 460,
  pairing: PAIRINGS[0]!,
  rhythm: 'expansive' as Rhythm, // the opening state: the fuller stretch makes the case at first sight
  native: false,
  hanging: true,
  xray: false,
  markAlts: false,
  /** Whether the face in use has an alternate that widens a word on this page */
  liveAlts: false,
  /** Alternate features that do so, for the colophon's code */
  liveTags: [] as string[],
};

let controllers: JustifyController[] = [];
let mountToken = 0;

function options(isTitle = false): JustifyOptions {
  return {
    stretchStyle: state.rhythm,
    hangingPunctuation: state.hanging,
    alternateFeatures: state.pairing.alternates,
    maxAlternatesPerLine: state.pairing.alternates ? 1 : undefined,
    ...(state.pairing.tatweel === false
      ? { maxKashidaWidth: 0, maxTatweelsPerWord: 0 }
      : isTitle
        ? { maxKashidaWidth: 2.5 }
        : {}),
    // Width changes go through the library's own resize handling; this marks when its
    // relayout ends, so the page can time it (below)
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
  controllers = [justify(titleEl, options(true)), ...justifyAll(bodyParagraphs, options(false))];
  timed(() => relayoutAll(controllers));
  readLiveAlternates();
}

/**
 * Reads, from what the library prepared, which alternates widen a word in the face in use:
 * no list of which Google face has what, and no font parsing on this page.
 */
function readLiveAlternates(): void {
  const tags = new Set<string>();
  for (const c of controllers) {
    for (const w of c.getPrepared().words) {
      for (const o of w.options) if (o.quotaGroup === 'alternate' && o.featureTag) tags.add(o.featureTag);
    }
  }
  state.liveAlts = tags.size > 0;
  state.liveTags = (state.pairing.alternates ?? []).filter((t) => tags.has(t));
  syncAltsBtn();
  renderCode();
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
// While a width keeps changing, the library relays out from a frame callback before the
// frame's layout. To time that alone, `frameMark` is set from a frame callback of our own that
// runs just before it: started from this observer (created before the library's, so it runs
// first and its callback is queued first) and kept going while the width moves.
let frameMark = 0;
let markFrameId = 0;
let markIdleFrames = 0;
function markFrame(): void {
  frameMark = performance.now();
  markFrameId = ++markIdleFrames < 20 ? requestAnimationFrame(markFrame) : 0;
}
new ResizeObserver(() => {
  const w = firstAr.getBoundingClientRect().width;
  // Our own relayouts change the height; only a new width counts
  if (Math.abs(w - lastWidth) < 0.5) return;
  lastWidth = w;
  if (!controllers.length) return showFigures(0);
  markIdleFrames = 0;
  if (!markFrameId) markFrameId = requestAnimationFrame(markFrame);
  // This frame's start: a mark from an earlier frame means the library has not laid out this
  // width yet (the first change of a resize), and it goes untimed
  const frameStart = (document.timeline.currentTime as number | null) ?? 0;
  const mark = frameMark;
  if (mark < frameStart) return;
  setTimeout(() => {
    if (lastCommit > mark) showFigures(lastCommit - mark);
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

const measureBar = document.getElementById('measureBar')!;
const measureSlider = document.getElementById('measureSlider') as HTMLInputElement;
const measureReadout = document.getElementById('measureReadout')!;
const colophon = document.getElementById('colophon')!;

function setMeasure(px: number): void {
  const max = maxMeasure();
  state.measure = Math.round(Math.min(max, Math.max(MEASURE_MIN, px)));
  root.style.setProperty('--measure', `${state.measure}px`);
  measureSlider.min = String(MEASURE_MIN);
  measureSlider.max = String(Math.max(MEASURE_MIN, max));
  measureSlider.value = String(state.measure);
  measureReadout.textContent = `${state.measure} px`;
  for (const rail of rails) {
    rail.setAttribute('aria-valuenow', String(state.measure));
    rail.setAttribute('aria-valuetext', `${state.measure} pixels`);
  }
  // The ResizeObserver on the first paragraph (below) re-lays out the page, timed
}

function syncMeasureRange(): void {
  const max = maxMeasure();
  measureSlider.min = String(MEASURE_MIN);
  measureSlider.max = String(Math.max(MEASURE_MIN, max));
  const clamped = Math.min(max, Math.max(MEASURE_MIN, state.measure));
  if (clamped !== state.measure) {
    setMeasure(clamped);
  } else {
    measureSlider.value = String(state.measure);
    measureReadout.textContent = `${state.measure} px`;
  }
  const wide = matchMedia('(min-width: 901px)').matches;
  for (const rail of rails) {
    rail.tabIndex = wide ? 0 : -1;
  }
}

measureSlider.addEventListener('input', () => {
  setMeasure(Number(measureSlider.value));
});

const rails = [...document.querySelectorAll<HTMLElement>('.rail')];

// The rule under the subtitle sticks at the bar's lower edge; once it docks there the bar
// takes the paper colour, the rule now being the bar's own border
const titleRule = document.getElementById('titleRule')!;
const bar = document.querySelector<HTMLElement>('.bar')!;
let dockQueued = false;
const syncDocked = (): void => {
  dockQueued = false;
  const docked = titleRule.getBoundingClientRect().top <= bar.getBoundingClientRect().bottom + 0.5;
  root.classList.toggle('docked', docked);
  root.classList.toggle('scrolled', window.scrollY > 24);
  const barH = measureBar.offsetHeight;
  const atColophon = barH > 0 && colophon.getBoundingClientRect().top <= window.innerHeight - barH + 0.5;
  root.classList.toggle('at-colophon', atColophon);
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
window.addEventListener('resize', () => {
  syncMeasureRange();
  syncDocked();
});
syncDocked();

// The hairline belongs to the specimen, not the colophon: stop it on the colophon's top rule.
// Read from `colophon` (never sticky) rather than `colophonRule` (sticky on mobile).
const placeRailsEnd = (): void => {
  const end = colophon.getBoundingClientRect().top + window.scrollY;
  root.style.setProperty('--rails-end', `${Math.round(end)}px`);
  syncDocked();
};
new ResizeObserver(placeRailsEnd).observe(document.getElementById('sheet')!);
for (const rail of rails) {
  rail.setAttribute('aria-valuemin', String(MEASURE_MIN));
  rail.setAttribute('aria-valuemax', String(MEASURE_MAX));
  // Keyboard: moving the leading (left) edge left widens the column
  rail.addEventListener('keydown', (e) => {
    if (!matchMedia('(min-width: 901px)').matches) return;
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
    if (!matchMedia('(min-width: 901px)').matches) return;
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

let pairingToken = 0;

/**
 * Switches the page to another pairing. Its faces load first, while the page stays set in
 * the last one; then the face, sizes and justification change in one task, so no frame shows
 * a fallback face or unjustified text.
 */
async function selectPairing(next: Pairing): Promise<void> {
  if (next.key === state.pairing.key) {
    faceTrigger.removeAttribute('data-loading');
    return;
  }
  const token = ++pairingToken;
  faceTrigger.toggleAttribute('data-loading', !!next.custom);
  try {
    await loadPairingFaces(next);
  } catch {
    // Justify against whatever renders
  }
  if (token !== pairingToken) return;
  faceTrigger.removeAttribute('data-loading');
  state.pairing = next;
  pairingBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.pairing === next.key)));
  faceTrigger.dataset.active = String(!!next.custom);
  faceLabel.textContent = next.custom ? next.arName : 'another face';
  applyPairing();
  // Unknown until the library measures the new face (under plain CSS, once a kashida mode returns)
  state.liveAlts = false;
  state.liveTags = [];
  syncAltsBtn();
  renderCode();
  void mount();
}

function loadPairingFaces(p: Pairing): Promise<unknown> {
  return Promise.all([
    document.fonts.load(`${p.size}px ${p.ar}`, 'الكشيدة'),
    document.fonts.load(`${p.size}px ${p.latin}`, 'OpenType'),
  ]);
}

for (const btn of pairingBtns) {
  btn.addEventListener('click', () => {
    void selectPairing(PAIRINGS.find((p) => p.key === btn.dataset.pairing) ?? PAIRINGS[0]!);
  });
}

/* ── The type slip: open, filter, pick, or name any Google Fonts face ── */

const slip = document.getElementById('faceSlip')!;
const faceSearch = document.getElementById('faceSearch') as HTMLInputElement;
const faceList = document.getElementById('faceList')!;
const faceHint = document.getElementById('faceHint')!;
const faceNote = slip.closest<HTMLElement>('.note')!;

/** One <link> per family, added on first use; resolves once its CSS is in. */
const faceLinks = new Map<string, Promise<void>>();

function cssUrl(family: string, weights: boolean): string {
  const name = encodeURIComponent(family).replace(/%20/g, '+');
  return `https://fonts.googleapis.com/css2?family=${name}${weights ? ':wght@400;700' : ''}&display=swap`;
}

/**
 * Adds the family's stylesheet. Bold is asked for first; a family with one weight makes
 * Google answer 400 to that, so it is asked for again plainly. Rejects if neither exists.
 */
function linkFamily(family: string): Promise<void> {
  let done = faceLinks.get(family);
  if (done) return done;
  done = (async () => {
    for (const weights of [true, false]) {
      const href = cssUrl(family, weights);
      const res = await fetch(href).catch(() => null);
      if (!res?.ok) continue;
      await new Promise<void>((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.onload = link.onerror = () => resolve();
        document.head.append(link);
      });
      return;
    }
    throw new Error('not found');
  })();
  faceLinks.set(family, done);
  done.catch(() => faceLinks.delete(family));
  return done;
}

/** Loads a face's Arabic files; rejects when the family is missing or has no Arabic. */
async function loadFace(face: Face): Promise<void> {
  await linkFamily(face.family);
  const loaded = await document.fonts.load(`${GENRES[face.genre].size}px '${face.family}'`, 'الكشيدة');
  if (loaded.length === 0) throw new Error('no Arabic');
}

let slipOptions: Array<{ el: HTMLLIElement; face: Face }> = [];
let active = -1;

function allGroups(): Array<{ label: string; faces: Face[] }> {
  return addedFaces.length ? [...FACE_GROUPS, { label: 'Added', faces: addedFaces }] : FACE_GROUPS;
}

function renderSlip(): void {
  const q = faceSearch.value.trim().toLowerCase();
  faceList.replaceChildren();
  slipOptions = [];
  for (const group of allGroups()) {
    const faces = group.faces.filter((f) => f.family.toLowerCase().includes(q));
    if (!faces.length) continue;
    const head = document.createElement('li');
    head.className = 'slip-group';
    head.setAttribute('role', 'presentation');
    head.textContent = group.label;
    faceList.append(head);
    for (const face of faces) {
      const el = document.createElement('li');
      el.className = 'slip-option';
      el.id = `face-${slipOptions.length}`;
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', String(state.pairing.key === `gf:${face.family}`));
      el.textContent = face.family;
      el.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the box
      el.addEventListener('click', () => pick(face));
      // Warm the face while the pointer rests on it
      let warm = 0;
      el.addEventListener('pointerenter', () => {
        warm = window.setTimeout(() => void loadFace(face).catch(() => {}), 120);
      });
      el.addEventListener('pointerleave', () => clearTimeout(warm));
      faceList.append(el);
      slipOptions.push({ el, face });
    }
  }
  const current = slipOptions.findIndex((o) => o.el.getAttribute('aria-selected') === 'true');
  setActive(q ? 0 : current);
  faceHint.textContent =
    slipOptions.length || !q ? '' : `Enter loads “${faceSearch.value.trim()}” from Google Fonts`;
}

function setActive(i: number): void {
  slipOptions[active]?.el.classList.remove('is-active');
  active = slipOptions.length ? Math.max(-1, Math.min(i, slipOptions.length - 1)) : -1;
  const o = slipOptions[active];
  o?.el.classList.add('is-active');
  o?.el.scrollIntoView({ block: 'nearest' });
  if (o) faceSearch.setAttribute('aria-activedescendant', o.el.id);
  else faceSearch.removeAttribute('aria-activedescendant');
}

/**
 * Sets the slip under the trigger, inside the note's column (flush with the note on narrow
 * screens), no taller than the window leaves below it; with too little room it opens above.
 */
function placeSlip(): void {
  const note = faceNote.getBoundingClientRect();
  const t = faceTrigger.getBoundingClientRect();
  const narrow = !matchMedia('(min-width: 901px)').matches;
  const width = slip.offsetWidth;
  const left = narrow ? 0 : Math.max(0, Math.min(t.left - note.left, note.width - width));
  const gap = 6;
  const cap = narrow ? Math.min(320, innerHeight * 0.5) : Math.min(360, innerHeight * 0.6);
  const below = innerHeight - t.bottom - gap - 12;
  const above = t.top - bar.getBoundingClientRect().bottom - gap - 12;
  const up = below < Math.min(cap, 220) && above > below;
  slip.style.maxHeight = `${Math.max(160, Math.min(cap, up ? above : below))}px`;
  slip.style.left = `${left}px`;
  slip.style.top = up ? 'auto' : `${t.bottom - note.top + gap}px`;
  slip.style.bottom = up ? `${note.bottom - t.top + gap}px` : 'auto';
}

function openSlip(): void {
  slip.hidden = false;
  faceTrigger.setAttribute('aria-expanded', 'true');
  faceSearch.value = '';
  renderSlip();
  placeSlip();
  faceSearch.focus();
}

function closeSlip(refocus: boolean): void {
  if (slip.hidden) return;
  slip.hidden = true;
  faceTrigger.setAttribute('aria-expanded', 'false');
  if (refocus) faceTrigger.focus();
}

async function pick(face: Face): Promise<void> {
  closeSlip(true);
  faceTrigger.toggleAttribute('data-loading', true);
  try {
    await loadFace(face);
  } catch {
    faceTrigger.removeAttribute('data-loading');
    return;
  }
  await selectPairing(facePairing(face));
}

/** A name typed into the box: try it on Google Fonts, and keep it in the slip if it loads. */
async function pickTyped(name: string): Promise<void> {
  const known = allGroups()
    .flatMap((g) => g.faces)
    .find((f) => f.family.toLowerCase() === name.toLowerCase());
  if (known) return pick(known);
  // Google's family names are title-cased; take a lower-case entry as meant that way
  const typed = name.replace(/\s+/g, ' ');
  const family =
    typed === typed.toLowerCase() ? typed.replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : typed;
  const face: Face = { family, genre: 'naskh' };
  faceHint.textContent = `Loading “${face.family}”…`;
  faceTrigger.toggleAttribute('data-loading', true);
  try {
    await loadFace(face);
  } catch (err) {
    faceTrigger.removeAttribute('data-loading');
    faceHint.textContent =
      (err as Error).message === 'no Arabic' ? `“${face.family}” has no Arabic` : 'Not found';
    return;
  }
  addedFaces.push(face);
  await pick(face);
}

faceTrigger.addEventListener('click', () => (slip.hidden ? openSlip() : closeSlip(true)));
faceSearch.addEventListener('input', renderSlip);
faceSearch.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') setActive(active + 1);
  else if (e.key === 'ArrowUp') setActive(active - 1);
  else if (e.key === 'Escape') closeSlip(true);
  else if (e.key === 'Enter') {
    const o = slipOptions[active];
    const typed = faceSearch.value.trim();
    if (o) void pick(o.face);
    else if (typed) void pickTyped(typed);
  } else return;
  e.preventDefault();
});
// A press anywhere outside the slip and its trigger closes it
document.addEventListener('pointerdown', (e) => {
  const t = e.target as Node;
  if (!slip.contains(t) && !faceTrigger.contains(t)) closeSlip(false);
});
slip.addEventListener('focusout', (e) => {
  const to = e.relatedTarget as Node | null;
  if (to && !slip.contains(to) && to !== faceTrigger) closeSlip(false);
});
window.addEventListener('resize', () => !slip.hidden && placeSlip());

/* ── Wide screens: the marginalia stack as the text scrolls (style.css) ──
   Each note sticks under the title rule, lower by the notes above it, so the next one to come
   up rests beneath them. Its run (the block it sticks in) reaches from its own section down to
   the stack's floor, less the room the notes after it take, so the stack leaves with the page,
   its foot on that floor. The floor is the colophon's rule, less the space the title rule keeps
   above the text (72px), so the stack ends as far above the closing rule as the text starts
   below the opening one, whatever the last paragraph's length. Taller than the window, the
   whole stack sits higher by the overflow: the earliest notes go up with their text and
   nothing scrolls on its own. */
const runs = [...document.querySelectorAll<HTMLElement>('.note-run')];
const runNotes = runs.map((r) => r.querySelector<HTMLElement>('.note')!);
const STACK_GAP = 28; // from one note's foot to the next note's number
const STACK_FOOT = 24; // kept clear at the bottom of the window
let stackQueued = false;
function stackNotes(): void {
  stackQueued = false;
  if (!matchMedia('(min-width: 901px)').matches) {
    for (const r of runs) r.style.removeProperty('--run-h'), r.style.removeProperty('--run-pull');
    for (const n of runNotes) n.style.removeProperty('--stick-top');
    return;
  }
  const y = scrollY;
  const head = parseFloat(getComputedStyle(titleRule).top) + 24; // under the title rule
  const end =
    colophon.getBoundingClientRect().top + y - parseFloat(getComputedStyle(titleRule).marginBottom);
  const sized = runs.map((r, i) => {
    const n = runNotes[i]!;
    // The number sits above the title, out of flow: count it in the note's height
    const lift = n.getBoundingClientRect().top - n.querySelector('.note-no')!.getBoundingClientRect().top;
    const box = n.offsetHeight;
    return { r, n, lift, top: r.getBoundingClientRect().top + y, box, tall: box + lift };
  });
  const total = sized.reduce((a, s) => a + s.tall, 0) + STACK_GAP * (sized.length - 1);
  const over = Math.max(0, total - (innerHeight - head - STACK_FOOT));
  let above = 0;
  for (const s of sized) {
    const room = total - above - s.tall; // the notes after this one, and the gaps before them
    const h = Math.max(s.box, end - room - s.top);
    s.r.style.setProperty('--run-h', `${h}px`);
    s.r.style.setProperty('--run-pull', `${s.box - h}px`);
    s.n.style.setProperty('--stick-top', `${head - over + above + s.lift}px`);
    above += s.tall + STACK_GAP;
  }
}
const queueStack = (): void => {
  if (stackQueued) return;
  stackQueued = true;
  requestAnimationFrame(stackNotes);
};
// The notes' own sizes, and the paragraphs', which move where each run starts and the floor
const stackObserver = new ResizeObserver(queueStack);
for (const n of runNotes) stackObserver.observe(n);
for (const p of document.querySelectorAll('.body .ar')) stackObserver.observe(p);
window.addEventListener('resize', queueStack);
queueStack();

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
    else timed(() => controllers.forEach((c, i) => c.update(options(i === 0))));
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
  timed(() => controllers.forEach((c, i) => c.update(options(i === 0))));
  renderCode();
});

xrayBtn.addEventListener('click', () => {
  state.xray = !state.xray;
  xrayBtn.setAttribute('aria-checked', String(state.xray));
  root.classList.toggle('xray', state.xray && !state.native);
});

/* ── Marking alternates: tint the words the layout set in an alternate ── */

/**
 * Shown only when the face in use has an alternate that widens a word here (measured by the
 * library), so the switch never lights nothing; disabled (and struck through) under plain CSS.
 */
function syncAltsBtn(): void {
  const hasAlts = state.liveAlts;
  const usable = !state.native && hasAlts;
  altsTail.hidden = !hasAlts;
  altsBtn.disabled = !usable;
  altsBtn.title = usable
    ? 'Highlight words set in a calligraphic alternate'
    : 'Acts on kashida-justify: choose compact or expansive';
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
  // A picked face lists only the alternates that proved to widen a word in it
  const named = state.pairing.custom ? state.liveTags : state.pairing.alternates;
  const alts = named?.length ? named : undefined;
  const noTatweel = state.pairing.tatweel === false;
  if (tab === 'script') {
    const attrs = [
      'dir="rtl"',
      'data-kashida',
      expansive ? 'data-kashida-stretch="expansive"' : '',
      state.hanging ? '' : 'data-kashida-hanging="false"',
      alts ? `data-kashida-alternates="${alts.join(' ')}"` : '',
      noTatweel ? 'data-kashida-max-width="0"' : '',
    ].filter(Boolean);
    return [
      '<script src="https://cdn.jsdelivr.net/npm/kashida-justify@0.2.8/dist/auto.global.js" defer></script>',
      '',
      `<p ${attrs.join(' ')}>…</p>`,
    ].join('\n');
  }
  if (tab === 'esm') {
    const opts: string[] = [];
    if (expansive) opts.push("stretchStyle: 'expansive'");
    if (!state.hanging) opts.push('hangingPunctuation: false');
    if (alts) opts.push(`alternateFeatures: [${alts.map((a) => `'${a}'`).join(', ')}]`);
    if (noTatweel) opts.push('maxKashidaWidth: 0');
    return [
      "import { justifyAll } from 'kashida-justify';",
      '',
      `justifyAll('p[dir=rtl]'${opts.length ? `, { ${opts.join(', ')} }` : ''});`,
    ].join('\n');
  }
  const attrs = [
    expansive ? 'stretch="expansive"' : '',
    state.hanging ? '' : 'hanging="false"',
    alts ? `alternates="${alts.join(' ')}"` : '',
    noTatweel ? 'max-width="0"' : '']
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
syncMeasureRange();
renderCode();
void mount();
