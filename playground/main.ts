import {
  extractStyleProfile,
  justify,
  relayoutAll,
  type JustifyController,
} from '../src/index';
import {
  ensureRenderable,
  FONT_CATALOG,
  hasLocalFaces,
  inspectSource,
  loadLocalArabicFonts,
  localFontSource,
  localFontsSupported,
  type FontSource,
} from './font-catalog';
import {
  describeFeature,
  ALTERNATE_CANDIDATE_TAGS,
  type FontFeature,
  type FontInspection,
} from './font-features';

const SAMPLES: Record<string, string> = {
  richtext:
    'تتميز <a href="#arabic">الخطوط العربية</a> بجمال اتصال حروفها وانسيابها على السطر، فلا تعتمد في ضبط الهوامش على توسيع الفراغات بين الكلمات فحسب، بل تستخدم <strong>الكشيدة</strong> لتمديد الوصلات المختارة بعناية تحفظ توازن الفقرة.',
  tashkeel:
    'تَتَمَيَّزُ الْخُطُوطُ الْعَرَبِيَّةُ بِجَمَالِ اتِّصَالِ حُرُوفِهَا وَانْسِيَابِهَا عَلَى السَّطْرِ، فَلَا تَعْتَمِدُ فِي ضَبْطِ الْهَوَامِشِ عَلَى تَوْسِيعِ الْفَرَاغَاتِ بَيْنَ الْكَلِمَاتِ فَحَسْبُ، بَلْ تَسْتَخْدِمُ الْكَشِيدَةَ لِتَمْدِيدِ الْوَصَلَاتِ الْمُخْتَارَةِ بِعِنَايَةٍ تَحْفَظُ تَوَازُنَ الْفِقْرَةِ.',
  bidi:
    'يدعم معيار W3C ALREQ وتقنيات OpenType الحديثة ضبط الفقرات العربية في عام 2026 دون تشويه المسافات، مع الحفاظ على <a href="#spec">توافق البحث والقراءة</a> عبر المتصفحات المختلفة.',
  shortRuns:
    'شهد تاريخ الطباعة العربية تطوراً جديداً يفتح طريق التصميم الرقمي أمام مدارس خطية متنوعة، ويضع قانون التوازن البصري معياراً واضحاً لحفظ إيقاع السطور وتناسق الهوامش.',
};

/** Feature entries shown instantly, before the font file has been fetched and inspected. */
const STATIC_FEATURES: Record<string, Array<{ tag: string; label: string }>> = {
  amiri: [
    { tag: 'ss01', label: 'Low Baa dot following a Raa or Waw' },
    { tag: 'ss02', label: 'Alternate medial Meem and final Alef combination' },
    { tag: 'ss07', label: 'Disable curvilinear Kashida' },
  ],
};

/** Shaping features that are on by default; toggling them to 1 changes nothing. */
const ALWAYS_ON = new Set([
  'abvm', 'blwm', 'calt', 'ccmp', 'clig', 'curs', 'fin2', 'fin3', 'fina', 'init', 'isol',
  'kern', 'liga', 'locl', 'mark', 'med2', 'medi', 'mkmk', 'rclt', 'rlig', 'rtlm', 'rvrn',
]);

const sources = new Map<string, FontSource>(FONT_CATALOG.map((src) => [src.key, src]));

const justifyTarget = document.getElementById('justifyTarget')!;
const nativeTarget = document.getElementById('nativeTarget')!;
const rightTarget = document.getElementById('rightTarget')!;

const justifyTitle = document.getElementById('justifyTitle')!;
const justifySub = document.getElementById('justifySub')!;
const justifyStats = document.getElementById('justifyStats')!;
const nativeStats = document.getElementById('nativeStats')!;
const rightStats = document.getElementById('rightStats')!;
const channelBadge = document.getElementById('channelBadge')!;

const widthSlider = document.getElementById('widthSlider') as HTMLInputElement;
const widthValue = document.getElementById('widthValue')!;
const measureRails = Array.from(document.querySelectorAll<HTMLElement>('.ar-rail'));
const fontSelect = document.getElementById('fontSelect') as HTMLSelectElement;
const sampleSelect = document.getElementById(
  'sampleSelect'
) as HTMLSelectElement;
const featureSelect = document.getElementById(
  'featureSelect'
) as HTMLSelectElement;
const customFeatureInput = document.getElementById(
  'customFeatureInput'
) as HTMLInputElement;
const kashidaSlider = document.getElementById(
  'kashidaSlider'
) as HTMLInputElement;
const kashidaValue = document.getElementById('kashidaValue')!;
const spaceSlider = document.getElementById('spaceSlider') as HTMLInputElement;
const spaceValue = document.getElementById('spaceValue')!;
const sizeSlider = document.getElementById('sizeSlider') as HTMLInputElement;
const sizeValue = document.getElementById('sizeValue')!;
const customTextGroup = document.getElementById('customTextGroup')!;
const customText = document.getElementById('customText') as HTMLTextAreaElement;
const xrayToggle = document.getElementById('xrayToggle') as HTMLButtonElement;
const hangingToggle = document.getElementById('hangingToggle') as HTMLButtonElement;
const markAltsToggle = document.getElementById('markAltsToggle') as HTMLButtonElement;
const resetDefaultsBtn = document.getElementById('resetDefaultsBtn') as HTMLButtonElement;
const stretchButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#stretchSwitch [data-stretch]')
);
let stretchStyle: 'compact' | 'expansive' = 'compact';
const modeButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#modeSwitch [data-mode]')
);
let renderMode: 'c-dom' | 'single-dom' = 'c-dom';
let xrayEnabled = false;
let hangingPunctuation = true;
let markAlternates = false;
let preserveMenuSelection = false;
const alternateSelect = document.getElementById(
  'alternateSelect'
) as HTMLSelectElement;
const fontStatus = document.getElementById('fontStatus')!;
const selectionOutput = document.getElementById('selectionOutput')!;

let justifyCtrl: JustifyController | null = null;

function countRenderedLines(el: HTMLElement): number {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const tops: number[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (r.width > 0 && r.height > 0) {
        const t = Math.round(r.top);
        if (!tops.some((existing) => Math.abs(existing - t) <= 4)) {
          tops.push(t);
        }
      }
    }
  }
  return tops.length;
}

function formatControllerStats(ctrl: JustifyController | null): string {
  if (!ctrl) return '';
  const lines = ctrl.getLastLayout();
  let stretchedWords = 0;
  const alternateByTag = new Map<string, number>();
  let maxRatio = 0;
  let minRatio = Infinity;
  for (const line of lines) {
    for (const opt of line.selectedOptions) {
      if (opt !== null) stretchedWords++;
      if (opt?.quotaGroup === 'alternate') {
        const tag = opt.featureTag ?? '?';
        alternateByTag.set(tag, (alternateByTag.get(tag) ?? 0) + 1);
      }
    }
    if (!line.isLastLine && line.words.length > 1) {
      maxRatio = Math.max(maxRatio, line.spaceRatio);
      minRatio = Math.min(minRatio, line.spaceRatio);
    }
  }
  const alternateTotal = Array.from(alternateByTag.values()).reduce((a, b) => a + b, 0);
  const breakdown =
    alternateByTag.size > 1
      ? ` (${Array.from(alternateByTag, ([t, n]) => `${t} ${n}`).join(', ')})`
      : alternateByTag.size === 1
        ? ` (${Array.from(alternateByTag.keys())[0]})`
        : '';
  const alternates = alternateSelect.value ? ` · ${alternateTotal} alternate${alternateTotal === 1 ? '' : 's'}${breakdown}` : '';
  const spaces =
    minRatio === Infinity
      ? ''
      : ` · word space ${minRatio.toFixed(2)}–${maxRatio.toFixed(2)}×`;
  return `${lines.length} lines · ${stretchedWords} words stretched${alternates}${spaces}`;
}

let batchingWidth = false;
let nativeStatsTimer = 0;

function updateChannelBadge(): void {
  const prof = extractStyleProfile(justifyTarget);
  channelBadge.textContent = prof.needsDomSandbox
    ? `Measured in: DOM sandbox (${prof.fontFeatureSettings})`
    : 'Measured in: offscreen Canvas';
}

function updateModeCopy(): void {
  const single = renderMode === 'single-dom';
  justifyTitle.textContent = single ? 'Single-DOM (one layer)' : 'C-DOM (default, two layers)';
  justifySub.textContent = single
    ? 'One soft-wrapped layer; copy and drag strip U+0640'
    : 'aria-hidden visual layer over a transparent inline layer: links stay whole, no doubled ink';
}

function hasLiveAlternates(): boolean {
  const prep = justifyCtrl?.getPrepared();
  return (
    !!prep &&
    prep.words.some((w) => w.options.some((o) => o.quotaGroup === 'alternate'))
  );
}

function syncMarkAlternates(): void {
  const available = hasLiveAlternates();
  markAltsToggle.disabled = !available;
  markAltsToggle.title = available
    ? 'Highlight words set in a calligraphic alternate'
    : 'Available when the chosen alternate feature widens words in this font';
  document.body.setAttribute(
    'data-kashida-mark-alts',
    markAlternates && available ? 'true' : 'false'
  );
}

function updateStats(includeNative = true): void {
  justifyStats.textContent = formatControllerStats(justifyCtrl);
  syncMarkAlternates();
  scheduleSettingsSave();
  if (includeNative) {
    nativeStats.textContent = `${countRenderedLines(nativeTarget)} lines`;
    rightStats.textContent = `${countRenderedLines(rightTarget)} lines`;
  }
}

function scheduleNativeStats(): void {
  clearTimeout(nativeStatsTimer);
  nativeStatsTimer = window.setTimeout(() => updateStats(true), 80);
}

function currentSource(): FontSource {
  return sources.get(fontSelect.value) ?? FONT_CATALOG[0]!;
}

function addOption(parent: HTMLElement, value: string, label: string): void {
  const opt = document.createElement('option');
  opt.value = value;
  opt.textContent = label;
  parent.appendChild(opt);
}

function buildFontSelect(locals: FontSource[]): void {
  const current = fontSelect.value || 'system';
  fontSelect.innerHTML = '';
  const groups: Array<[string, FontSource[]]> = [
    ['System', FONT_CATALOG.filter((s) => s.group === 'system')],
    ['Web fonts (Google Fonts)', FONT_CATALOG.filter((s) => s.group === 'web')],
  ];
  if (locals.length > 0) {
    groups.push([`Local fonts (${locals.length} with Arabic glyphs)`, locals]);
  }
  for (const [label, list] of groups) {
    const group = document.createElement('optgroup');
    group.label = label;
    for (const src of list) addOption(group, src.key, src.label);
    fontSelect.appendChild(group);
  }
  fontSelect.value = sources.has(current) ? current : 'system';
}

function featureLabel(f: FontFeature): string {
  const desc = describeFeature(f);
  return desc ? `${f.tag} · ${desc}` : f.tag;
}

/** Fills the font-feature-settings menu from the inspected font, keeping the selection. */
function populateFeatureOptions(inspection: FontInspection | null): void {
  const prev = featureSelect.value;
  featureSelect.innerHTML = '';
  addOption(featureSelect, 'normal', 'normal (font default)');

  if (inspection) {
    const offerable = inspection.features.filter((f) => !ALWAYS_ON.has(f.tag));
    for (const [label, list] of [
      ['Arabic', offerable.filter((f) => f.arabic)],
      ['Other scripts', offerable.filter((f) => !f.arabic)],
    ] as const) {
      if (list.length === 0) continue;
      const group = document.createElement('optgroup');
      group.label = label;
      for (const f of list) addOption(group, `"${f.tag}" 1`, featureLabel(f));
      featureSelect.appendChild(group);
    }
  } else {
    for (const f of STATIC_FEATURES[fontSelect.value] ?? []) {
      addOption(featureSelect, `"${f.tag}" 1`, `${f.tag} · ${f.label}`);
    }
  }
  addOption(featureSelect, 'custom', 'Custom font-feature-settings…');

  const values = Array.from(featureSelect.options).map((o) => o.value);
  if (values.includes(prev)) {
    featureSelect.value = prev;
  } else if (!inspection && preserveMenuSelection && prev && prev !== 'normal') {
    addOption(featureSelect, prev, prev);
    featureSelect.value = prev;
  } else {
    featureSelect.value = 'normal';
  }
  customFeatureInput.disabled = featureSelect.value !== 'custom';
}

/**
 * Fills the alternateFeatures menu with GSUB features usable as width-gaining alternate
 * candidates: jalt / cswh / swsh / salt first (in that order), then stylistic sets and
 * character variants. Only features the `arab` script reaches can change Arabic text
 * (Google Sans registers jalt for Latin and other scripts alone). Returns true when the
 * selected value had to change.
 */
function populateAlternateOptions(inspection: FontInspection | null): boolean {
  const prev = alternateSelect.value;
  alternateSelect.innerHTML = '';
  addOption(alternateSelect, '', 'Off');
  const gsub = (inspection?.features ?? []).filter((f) => f.arabicGsub);
  const ordered = [
    ...ALTERNATE_CANDIDATE_TAGS.map((t) => gsub.find((f) => f.tag === t)).filter(
      (f): f is FontFeature => !!f
    ),
    ...gsub.filter((f) => /^(ss|cv)\d\d$/.test(f.tag)),
  ];
  // Spec priority jalt > cswh > swsh: offered as one ordered list when 2+ are present
  const priority = ['jalt', 'cswh', 'swsh'].filter((t) => gsub.some((f) => f.tag === t));
  if (priority.length >= 2) {
    addOption(alternateSelect, priority.join(','), `By priority: ${priority.join(' → ')}`);
  }
  for (const f of ordered) addOption(alternateSelect, f.tag, featureLabel(f));
  const values = Array.from(alternateSelect.options).map((o) => o.value);
  if (values.includes(prev)) {
    alternateSelect.value = prev;
  } else if (!inspection && preserveMenuSelection && prev) {
    addOption(alternateSelect, prev, prev);
    alternateSelect.value = prev;
  } else {
    alternateSelect.value = '';
  }
  return alternateSelect.value !== prev;
}

function describeInspection(src: FontSource, inspection: FontInspection): string {
  const total = inspection.features.length;
  const arabic = inspection.features.filter((f) => f.arabic).length;
  const parts = [`${src.label}: ${total} OpenType features (${arabic} for Arabic)`];
  if (inspection.aat) {
    parts.push(total === 0 ? 'AAT font (morx), no OpenType feature tables' : 'also has AAT (morx) tables');
  }
  if (!inspection.hasArabic) parts.push('note: no Arabic glyphs, so text falls back to another font');
  const candidates = ALTERNATE_CANDIDATE_TAGS.filter((t) =>
    inspection.features.some((f) => f.tag === t && f.arabicGsub)
  );
  parts.push(candidates.length ? `alternate candidates: ${candidates.join(', ')}` : 'no jalt/cswh/swsh/salt');
  return parts.join(' · ');
}

let fontToken = 0;

/** Applies the selected font now, then loads/inspects its file and refreshes the menus. */
function onFontChange(): void {
  const token = ++fontToken;
  const src = currentSource();
  populateFeatureOptions(null);
  if (populateAlternateOptions(null)) mountAll();
  applyTypographyStyles();
  justifyCtrl?.reprepare();
  updateChannelBadge();
  updateStats();

  if (src.group === 'system') {
    fontStatus.textContent =
      'System fallback stack: no font file to read. Load local fonts to pick Geeza Pro and others and inspect their features.';
    return;
  }
  fontStatus.textContent = `Reading the font file for ${src.label}…`;

  void (async () => {
    try {
      await ensureRenderable(src);
      if (token !== fontToken) return;
      justifyCtrl?.reprepare();
      if (src.group === 'local' && !hasLocalFaces()) {
        fontStatus.textContent = `${src.label}: features will be inspected once local fonts load…`;
        return;
      }
      const inspection = await inspectSource(src);
      if (token !== fontToken) return;
      populateFeatureOptions(inspection);
      const alternateChanged = populateAlternateOptions(inspection);
      fontStatus.textContent = inspection
        ? describeInspection(src, inspection)
        : `${src.label}: the font file could not be read`;
      if (alternateChanged) mountAll();
      updateChannelBadge();
      updateStats();
    } catch (err) {
      if (token !== fontToken) return;
      fontStatus.textContent = `${src.label} failed to load: ${(err as Error).message}`;
    }
  })();
}

function resolveFeatureSetting(): string {
  if (featureSelect.value === 'custom') {
    const raw = customFeatureInput.value.trim();
    return raw.length > 0 ? raw : 'normal';
  }
  return featureSelect.value || 'normal';
}

function applyTypographyStyles(): void {
  const src = currentSource();
  const feat = resolveFeatureSetting();
  for (const el of [justifyTarget, nativeTarget, rightTarget]) {
    el.style.fontFamily = src.cssFamily;
    el.style.fontFeatureSettings = feat;
    el.style.fontSize = `${sizeSlider.value}px`;
  }
}

/** Custom text as markup: escaped, with each line break kept as `<br>`. */
function customHtml(): string {
  const text = customText.value.trim();
  if (!text) return '';
  const escaped = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return escaped.replace(/\r?\n/g, '<br>');
}

function mountAll(): void {
  justifyCtrl?.destroy();

  const html =
    sampleSelect.value === 'custom'
      ? customHtml()
      : (SAMPLES[sampleSelect.value] ?? SAMPLES.richtext!);
  justifyTarget.innerHTML = html;
  nativeTarget.innerHTML = html;
  rightTarget.innerHTML = html;

  applyTypographyStyles();

  const maxKashidaWidth = Number(kashidaSlider.value);
  kashidaValue.textContent = `${maxKashidaWidth.toFixed(2)}em`;
  const minSpaceRatio = Number(spaceSlider.value);
  spaceValue.textContent = `${minSpaceRatio.toFixed(2)}×`;

  const alternateFeatures = alternateSelect.value
    ? alternateSelect.value.split(',')
    : undefined;
  const onLayout = () => {
    if (!batchingWidth) updateStats();
  };
  justifyCtrl = justify(justifyTarget, {
    mode: renderMode,
    stretchStyle,
    hangingPunctuation,
    maxKashidaWidth,
    minSpaceRatio,
    alternateFeatures,
    onLayout,
  });

  updateModeCopy();
  updateChannelBadge();
  updateStats();
}

let widthRaf = 0;

function syncRailAria(): void {
  const value = widthSlider.value;
  const min = widthSlider.min;
  const max = widthSlider.max;
  for (const rail of measureRails) {
    rail.setAttribute('aria-valuemin', min);
    rail.setAttribute('aria-valuemax', max);
    rail.setAttribute('aria-valuenow', value);
    rail.setAttribute('aria-valuetext', `${value} pixels`);
  }
}

function flushWidth(): void {
  widthRaf = 0;
  const w = `${widthSlider.value}px`;
  widthValue.textContent = w;
  justifyTarget.style.width = w;
  nativeTarget.style.width = w;
  rightTarget.style.width = w;
  syncRailAria();
  const active = justifyCtrl ? [justifyCtrl] : [];
  if (active.length > 0) {
    batchingWidth = true;
    try {
      relayoutAll(active, { resizeOnly: true });
    } finally {
      batchingWidth = false;
    }
  }
  updateStats(false);
  scheduleNativeStats();
}

function scheduleWidth(): void {
  widthValue.textContent = `${widthSlider.value}px`;
  if (!widthRaf) {
    widthRaf = requestAnimationFrame(flushWidth);
  }
}

function applyWidthNow(): void {
  if (widthRaf) {
    cancelAnimationFrame(widthRaf);
    widthRaf = 0;
  }
  const w = `${widthSlider.value}px`;
  widthValue.textContent = w;
  justifyTarget.style.width = w;
  nativeTarget.style.width = w;
  rightTarget.style.width = w;
  syncRailAria();
}

function setMeasureWidth(px: number): void {
  const min = Number(widthSlider.min);
  const max = Number(widthSlider.max);
  const clamped = Math.round(Math.min(max, Math.max(min, px)));
  if (String(clamped) === widthSlider.value) return;
  widthSlider.value = String(clamped);
  widthSlider.dataset.atMax = String(clamped >= max);
  scheduleWidth();
}

widthSlider.addEventListener('input', () => {
  widthSlider.dataset.atMax = String(widthSlider.value === widthSlider.max);
  scheduleWidth();
});

// The measure can run to the full page width: the slider's ceiling follows the page
const specimens = document.querySelector('.specimens') as HTMLElement;
function syncWidthMax(): void {
  const max = Math.floor(specimens.clientWidth);
  if (String(max) === widthSlider.max) return;
  widthSlider.max = String(max);
  if (Number(widthSlider.value) > max || widthSlider.dataset.atMax === 'true') {
    widthSlider.value = String(max);
    scheduleWidth();
  } else {
    syncRailAria();
  }
}
new ResizeObserver(syncWidthMax).observe(specimens);
window.addEventListener('resize', syncWidthMax);
syncWidthMax();

/** Ends the rail drag in progress, if any. */
let endRailDrag: (() => void) | null = null;

for (const rail of measureRails) {
  const sign = rail.dataset.edge === 'right' ? 1 : -1;

  rail.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 40 : 10;
    if (e.key === 'ArrowRight') setMeasureWidth(Number(widthSlider.value) + sign * step);
    else if (e.key === 'ArrowLeft') setMeasureWidth(Number(widthSlider.value) - sign * step);
    else if (e.key === 'Home') setMeasureWidth(Number(widthSlider.min));
    else if (e.key === 'End') setMeasureWidth(Number(widthSlider.max));
    else return;
    e.preventDefault();
  });

  rail.addEventListener('pointerdown', (e) => {
    // Primary button only: a right click opens a context menu that swallows pointerup
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    endRailDrag?.();
    const startX = e.clientX;
    const box = rail.parentElement?.querySelector<HTMLElement>('.ar-box');
    const startWidth = box ? box.getBoundingClientRect().width : Number(widthSlider.value);
    const id = e.pointerId;
    const listeners = new AbortController();
    const opts = { signal: listeners.signal };
    const end = (): void => {
      listeners.abort();
      document.body.classList.remove('is-dragging');
      if (rail.hasPointerCapture(id)) rail.releasePointerCapture(id);
      endRailDrag = null;
    };
    endRailDrag = end;
    document.body.classList.add('is-dragging');
    rail.setPointerCapture(id);
    rail.addEventListener(
      'pointermove',
      (ev) => {
        if (ev.pointerId !== id) return;
        if (ev.pointerType === 'mouse' && (ev.buttons & 1) === 0) return end();
        // Specimens are centred, so each edge moves half as far as the measure changes:
        // twice the pointer's travel keeps the dragged hairline under the pointer
        setMeasureWidth(startWidth + sign * 2 * (ev.clientX - startX));
      },
      opts
    );
    rail.addEventListener('pointerup', end, opts);
    rail.addEventListener('pointercancel', end, opts);
    rail.addEventListener('lostpointercapture', end, opts);
    window.addEventListener('blur', end, opts);
  });
}

fontSelect.addEventListener('change', () => {
  onFontChange();
  if (document.fonts?.ready) {
    void document.fonts.ready.then(() => {
      setTimeout(updateStats, 80);
    });
  }
});

alternateSelect.addEventListener('change', mountAll);

const LOCAL_FONTS_CACHE_KEY = 'kashida-playground-local-fonts';
const AUTO_LOCAL_FONTS_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;
let localFontsLoading = false;
let localFontsLoaded = false;
let autoLocalFontsArmed = false;
let retryLocalFontsAfterLoad = false;

function readCachedLocalFonts(): FontSource[] {
  try {
    const raw = localStorage.getItem(LOCAL_FONTS_CACHE_KEY);
    if (!raw) return [];
    const names: unknown = JSON.parse(raw);
    if (!Array.isArray(names)) return [];
    return names
      .filter((n): n is string => typeof n === 'string' && n.length > 0)
      .map((family) => localFontSource(family));
  } catch {
    return [];
  }
}

function writeCachedLocalFonts(locals: FontSource[]): void {
  try {
    const families = locals.map((s) => s.localFamily).filter((f): f is string => !!f);
    localStorage.setItem(LOCAL_FONTS_CACHE_KEY, JSON.stringify(families));
  } catch {
    // Storage unavailable: the list still refreshes on next load after a gesture
  }
}

function disarmAutoLocalFonts(): void {
  if (!autoLocalFontsArmed) return;
  autoLocalFontsArmed = false;
  for (const type of AUTO_LOCAL_FONTS_EVENTS) {
    document.removeEventListener(type, onFirstGestureForFonts, true);
  }
}

function onFirstGestureForFonts(): void {
  disarmAutoLocalFonts();
  if (localFontsLoading) {
    retryLocalFontsAfterLoad = true;
    return;
  }
  void refreshLocalFonts();
}

function armAutoLocalFonts(): void {
  if (autoLocalFontsArmed) return;
  autoLocalFontsArmed = true;
  for (const type of AUTO_LOCAL_FONTS_EVENTS) {
    document.addEventListener(type, onFirstGestureForFonts, true);
  }
}

async function refreshLocalFonts(): Promise<void> {
  if (localFontsLoading || localFontsLoaded) return;
  localFontsLoading = true;
  try {
    const locals = await loadLocalArabicFonts();
    const previousKey = fontSelect.value;
    for (const [key, src] of Array.from(sources)) {
      if (src.group === 'local') sources.delete(key);
    }
    for (const src of locals) sources.set(src.key, src);
    buildFontSelect(locals);
    if (locals.length > 0) {
      localFontsLoaded = true;
      writeCachedLocalFonts(locals);
      disarmAutoLocalFonts();
    }
    const selectionChanged = fontSelect.value !== previousKey;
    if (selectionChanged || (locals.length > 0 && currentSource().group === 'local')) {
      const previousPreserve = preserveMenuSelection;
      preserveMenuSelection = true;
      onFontChange();
      preserveMenuSelection = previousPreserve;
    } else if (locals.length > 0) {
      fontStatus.textContent = `Found ${locals.length} local fonts with Arabic glyphs; added to the font menu.`;
    }
  } catch {
    // No user activation yet, or the API is blocked: retry on the first gesture
  } finally {
    localFontsLoading = false;
    if (retryLocalFontsAfterLoad) {
      retryLocalFontsAfterLoad = false;
      void refreshLocalFonts();
    }
  }
}

function initLocalFonts(): void {
  if (!localFontsSupported()) return;
  armAutoLocalFonts();
  void refreshLocalFonts().then(() => {
    if (localFontsLoaded) disarmAutoLocalFonts();
  });
}

sampleSelect.addEventListener('change', () => {
  customTextGroup.hidden = sampleSelect.value !== 'custom';
  if (sampleSelect.value === 'custom' && !customText.value) {
    // Start from the first sample as plain text, ready to edit
    customText.value = (SAMPLES.richtext ?? '').replace(/<[^>]+>/g, '');
  }
  mountAll();
});

let customTimer = 0;
customText.addEventListener('input', () => {
  clearTimeout(customTimer);
  customTimer = window.setTimeout(mountAll, 200);
});

// Only the layout depends on it: no new measurement
let spaceRaf = 0;
spaceSlider.addEventListener('input', () => {
  const minSpaceRatio = Number(spaceSlider.value);
  spaceValue.textContent = `${minSpaceRatio.toFixed(2)}×`;
  if (!spaceRaf) {
    spaceRaf = requestAnimationFrame(() => {
      spaceRaf = 0;
      const ratio = Number(spaceSlider.value);
      justifyCtrl?.update({ minSpaceRatio: ratio });
      updateStats(false);
      scheduleNativeStats();
    });
  }
});

sizeSlider.addEventListener('input', () => {
  sizeValue.textContent = `${sizeSlider.value}px`;
  applyTypographyStyles();
  justifyCtrl?.reprepare();
  updateChannelBadge();
  updateStats();
});

featureSelect.addEventListener('change', () => {
  customFeatureInput.disabled = featureSelect.value !== 'custom';
  applyTypographyStyles();
  justifyCtrl?.reprepare();
  updateChannelBadge();
  updateStats();
});

customFeatureInput.addEventListener('input', () => {
  applyTypographyStyles();
  justifyCtrl?.reprepare();
  updateChannelBadge();
  updateStats();
});

let kashidaRaf = 0;
kashidaSlider.addEventListener('input', () => {
  const maxKashidaWidth = Number(kashidaSlider.value);
  kashidaValue.textContent = `${maxKashidaWidth.toFixed(2)}em`;
  if (!kashidaRaf) {
    kashidaRaf = requestAnimationFrame(() => {
      kashidaRaf = 0;
      const maxK = Number(kashidaSlider.value);
      justifyCtrl?.update({ maxKashidaWidth: maxK });
      updateStats(false);
      scheduleNativeStats();
    });
  }
});
// Each style has its own per-word default; start the slider there
function setStretch(next: 'compact' | 'expansive'): void {
  if (next === stretchStyle) return;
  stretchStyle = next;
  for (const b of stretchButtons) b.setAttribute('aria-checked', String(b.dataset.stretch === next));
  kashidaSlider.value = next === 'expansive' ? '2' : '1.25';
  mountAll();
}
for (const b of stretchButtons) {
  b.addEventListener('click', () => setStretch(b.dataset.stretch as 'compact' | 'expansive'));
}
function setXray(on: boolean): void {
  xrayEnabled = on;
  xrayToggle.setAttribute('aria-checked', String(on));
  document.body.setAttribute('data-kashida-xray', on ? 'true' : 'false');
}
for (const b of modeButtons) {
  b.addEventListener('click', () => {
    const next = b.dataset.mode as 'c-dom' | 'single-dom';
    if (next === renderMode) return;
    renderMode = next;
    for (const other of modeButtons) {
      other.setAttribute('aria-checked', String(other.dataset.mode === next));
    }
    const single = renderMode === 'single-dom';
    // X-Ray only applies to the two C-DOM layers
    if (single) setXray(false);
    xrayToggle.disabled = single;
    updateModeCopy();
    justifyCtrl?.update({ mode: renderMode });
    updateStats(false);
    scheduleNativeStats();
  });
}
hangingToggle.addEventListener('click', () => {
  hangingPunctuation = !hangingPunctuation;
  hangingToggle.setAttribute('aria-checked', String(hangingPunctuation));
  justifyCtrl?.update({ hangingPunctuation });
  updateStats(false);
  scheduleNativeStats();
});
// C and E switch the stretch style, as on the showcase
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const t = e.target as HTMLElement;
  if (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
  const key = e.key.toLowerCase();
  if (key === 'c') setStretch('compact');
  else if (key === 'e') setStretch('expansive');
});

xrayToggle.addEventListener('click', () => {
  if (xrayToggle.disabled) return;
  setXray(!xrayEnabled);
  scheduleSettingsSave();
});

markAltsToggle.addEventListener('click', () => {
  if (markAltsToggle.disabled) return;
  markAlternates = !markAlternates;
  markAltsToggle.setAttribute('aria-checked', String(markAlternates));
  syncMarkAlternates();
  scheduleSettingsSave();
});

document.addEventListener('selectionchange', () => {
  const sel = window.getSelection()?.toString() ?? '';
  if (sel.length > 0) {
    const hasTatweel = sel.includes('\u0640');
    selectionOutput.textContent = `${sel}  [len=${sel.length}, hasU+0640=${hasTatweel}]`;
  }
});

if (document.fonts) {
  document.fonts.addEventListener('loadingdone', () => {
    setTimeout(() => {
      updateChannelBadge();
      updateStats();
    }, 50);
  });
}

interface PlaygroundSettings {
  width: number;
  size: number;
  font: string;
  sample: string;
  feature: string;
  customFeature: string;
  alternate: string;
  stretchStyle: 'compact' | 'expansive';
  maxKashidaWidth: number;
  minSpaceRatio: number;
  renderMode: 'c-dom' | 'single-dom';
  hangingPunctuation: boolean;
  xray: boolean;
  markAlternates: boolean;
  customText: string;
}

const SETTINGS_KEY = 'kashida-playground-settings';
const DEFAULT_SETTINGS: PlaygroundSettings = {
  width: 420,
  size: 19,
  font: 'system',
  sample: 'richtext',
  feature: 'normal',
  customFeature: '',
  alternate: '',
  stretchStyle: 'compact',
  maxKashidaWidth: 1.25,
  minSpaceRatio: 0.88,
  renderMode: 'c-dom',
  hangingPunctuation: true,
  xray: false,
  markAlternates: false,
  customText: '',
};
let settingsReady = false;
let saveTimer = 0;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function normalizeSettings(raw: unknown): PlaygroundSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const sample =
    typeof r.sample === 'string' && (r.sample === 'custom' || r.sample in SAMPLES)
      ? r.sample
      : d.sample;
  return {
    width: clampNumber(r.width, 200, Number(widthSlider.max), d.width),
    size: clampNumber(r.size, 12, 40, d.size),
    font: typeof r.font === 'string' ? r.font : d.font,
    sample,
    feature: typeof r.feature === 'string' && r.feature ? r.feature : d.feature,
    customFeature: typeof r.customFeature === 'string' ? r.customFeature : d.customFeature,
    alternate: typeof r.alternate === 'string' ? r.alternate : d.alternate,
    stretchStyle: r.stretchStyle === 'expansive' ? 'expansive' : 'compact',
    maxKashidaWidth: clampNumber(r.maxKashidaWidth, 0, 2.5, d.maxKashidaWidth),
    minSpaceRatio: clampNumber(r.minSpaceRatio, 0.5, 1, d.minSpaceRatio),
    renderMode: r.renderMode === 'single-dom' ? 'single-dom' : 'c-dom',
    hangingPunctuation:
      typeof r.hangingPunctuation === 'boolean' ? r.hangingPunctuation : d.hangingPunctuation,
    xray: typeof r.xray === 'boolean' ? r.xray : d.xray,
    markAlternates:
      typeof r.markAlternates === 'boolean' ? r.markAlternates : d.markAlternates,
    customText: typeof r.customText === 'string' ? r.customText : d.customText,
  };
}

function readSavedSettings(): PlaygroundSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return null;
  }
}

function setSelectValueOrTemp(select: HTMLSelectElement, value: string): void {
  if (value && !Array.from(select.options).some((o) => o.value === value)) {
    addOption(select, value, value);
  }
  select.value = value;
}

function applySettingsToControls(s: PlaygroundSettings): void {
  widthSlider.value = String(s.width);
  widthSlider.dataset.atMax = String(widthSlider.value === widthSlider.max);
  widthValue.textContent = `${widthSlider.value}px`;

  sizeSlider.value = String(s.size);
  sizeValue.textContent = `${sizeSlider.value}px`;

  spaceSlider.value = String(s.minSpaceRatio);
  spaceValue.textContent = `${Number(spaceSlider.value).toFixed(2)}×`;

  kashidaSlider.value = String(s.maxKashidaWidth);
  kashidaValue.textContent = `${Number(kashidaSlider.value).toFixed(2)}em`;

  stretchStyle = s.stretchStyle;
  for (const b of stretchButtons) {
    b.setAttribute('aria-checked', String(b.dataset.stretch === stretchStyle));
  }

  renderMode = s.renderMode;
  for (const b of modeButtons) {
    b.setAttribute('aria-checked', String(b.dataset.mode === renderMode));
  }

  hangingPunctuation = s.hangingPunctuation;
  hangingToggle.setAttribute('aria-checked', String(hangingPunctuation));

  xrayToggle.disabled = renderMode === 'single-dom';
  setXray(renderMode === 'c-dom' && s.xray);

  markAlternates = s.markAlternates;
  markAltsToggle.setAttribute('aria-checked', String(markAlternates));

  fontSelect.value = sources.has(s.font) ? s.font : 'system';
  sampleSelect.value = s.sample;
  customText.value = s.customText;
  customTextGroup.hidden = s.sample !== 'custom';

  customFeatureInput.value = s.customFeature;
  setSelectValueOrTemp(featureSelect, s.feature);
  customFeatureInput.disabled = featureSelect.value !== 'custom';
  setSelectValueOrTemp(alternateSelect, s.alternate);
}

function collectSettings(): PlaygroundSettings {
  return {
    width: Number(widthSlider.value),
    size: Number(sizeSlider.value),
    font: fontSelect.value || 'system',
    sample: sampleSelect.value || 'richtext',
    feature: featureSelect.value || 'normal',
    customFeature: customFeatureInput.value,
    alternate: alternateSelect.value,
    stretchStyle,
    maxKashidaWidth: Number(kashidaSlider.value),
    minSpaceRatio: Number(spaceSlider.value),
    renderMode,
    hangingPunctuation,
    xray: renderMode === 'c-dom' && xrayEnabled,
    markAlternates,
    customText: customText.value,
  };
}

function writeSettingsNow(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = 0;
  }
  if (!settingsReady) return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(collectSettings()));
  } catch {
    // Storage unavailable: settings last for the session only
  }
}

function scheduleSettingsSave(): void {
  if (!settingsReady) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = window.setTimeout(writeSettingsNow, 120);
}

function resetToDefaults(): void {
  settingsReady = false;
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    localStorage.removeItem(SETTINGS_KEY);
  } catch {
    // Nothing to clear
  }
  applySettingsToControls(DEFAULT_SETTINGS);
  applyWidthNow();
  preserveMenuSelection = true;
  mountAll();
  onFontChange();
  preserveMenuSelection = false;
  settingsReady = true;
}

resetDefaultsBtn.addEventListener('click', resetToDefaults);
window.addEventListener('pagehide', () => {
  if (settingsReady) writeSettingsNow();
});

const savedSettings = readSavedSettings();
const cachedLocalFonts = readCachedLocalFonts();
const savedFontKey = savedSettings?.font ?? '';
if (savedFontKey.startsWith('local:') && !cachedLocalFonts.some((s) => s.key === savedFontKey)) {
  const family = savedFontKey.slice('local:'.length);
  if (family) cachedLocalFonts.push(localFontSource(family));
}
for (const src of cachedLocalFonts) sources.set(src.key, src);
buildFontSelect(cachedLocalFonts);
populateFeatureOptions(null);
populateAlternateOptions(null);
preserveMenuSelection = true;
applySettingsToControls(savedSettings ?? DEFAULT_SETTINGS);
applyWidthNow();
mountAll();
onFontChange();
preserveMenuSelection = false;
settingsReady = true;
initLocalFonts();

// Expose controllers for Playwright E2E inspection
(window as unknown as Record<string, unknown>).__kashidaDebug = {
  getController: () => justifyCtrl,
  getCDomController: () => (renderMode === 'c-dom' ? justifyCtrl : null),
  getSingleDomController: () => (renderMode === 'single-dom' ? justifyCtrl : null),
  remount: mountAll,
  updateStats,
  justify,
};
