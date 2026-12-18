import {
  extractStyleProfile,
  justify,
  relayoutAll,
  type JustifyController,
} from '../src/index';
import {
  ensureRenderable,
  FONT_CATALOG,
  inspectSource,
  loadLocalArabicFonts,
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

const cDomTarget = document.getElementById('cDomTarget')!;
const singleDomTarget = document.getElementById('singleDomTarget')!;
const nativeTarget = document.getElementById('nativeTarget')!;
const rightTarget = document.getElementById('rightTarget')!;

const cDomStats = document.getElementById('cDomStats')!;
const singleDomStats = document.getElementById('singleDomStats')!;
const nativeStats = document.getElementById('nativeStats')!;
const rightStats = document.getElementById('rightStats')!;
const channelBadge = document.getElementById('channelBadge')!;

const widthSlider = document.getElementById('widthSlider') as HTMLInputElement;
const widthValue = document.getElementById('widthValue')!;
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
const xrayToggle = document.getElementById('xrayToggle') as HTMLInputElement;
const stretchButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#stretchSwitch [data-stretch]')
);
let stretchStyle: 'compact' | 'expansive' = 'compact';
const alternateSelect = document.getElementById(
  'alternateSelect'
) as HTMLSelectElement;
const localFontsBtn = document.getElementById(
  'localFontsBtn'
) as HTMLButtonElement;
const fontStatus = document.getElementById('fontStatus')!;
const selectionOutput = document.getElementById('selectionOutput')!;

let cDomCtrl: JustifyController | null = null;
let singleDomCtrl: JustifyController | null = null;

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
  const prof = extractStyleProfile(cDomTarget);
  channelBadge.textContent = prof.needsDomSandbox
    ? `Measured in: DOM sandbox (${prof.fontFeatureSettings})`
    : 'Measured in: offscreen Canvas';
}

function updateStats(includeNative = true): void {
  cDomStats.textContent = formatControllerStats(cDomCtrl);
  singleDomStats.textContent = formatControllerStats(singleDomCtrl);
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
  featureSelect.value = values.includes(prev) ? prev : 'normal';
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
  alternateSelect.value = values.includes(prev) ? prev : '';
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
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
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
      cDomCtrl?.reprepare();
      singleDomCtrl?.reprepare();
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
  for (const el of [cDomTarget, singleDomTarget, nativeTarget, rightTarget]) {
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
  cDomCtrl?.destroy();
  singleDomCtrl?.destroy();

  const html =
    sampleSelect.value === 'custom'
      ? customHtml()
      : (SAMPLES[sampleSelect.value] ?? SAMPLES.richtext!);
  cDomTarget.innerHTML = html;
  singleDomTarget.innerHTML = html;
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
  cDomCtrl = justify(cDomTarget, {
    mode: 'c-dom',
    stretchStyle,
    maxKashidaWidth,
    minSpaceRatio,
    alternateFeatures,
    onLayout,
  });
  singleDomCtrl = justify(singleDomTarget, {
    mode: 'single-dom',
    stretchStyle,
    maxKashidaWidth,
    minSpaceRatio,
    alternateFeatures,
    onLayout,
  });

  updateChannelBadge();
  updateStats();
}

let widthRaf = 0;

function flushWidth(): void {
  widthRaf = 0;
  const w = `${widthSlider.value}px`;
  widthValue.textContent = w;
  cDomTarget.style.width = w;
  singleDomTarget.style.width = w;
  nativeTarget.style.width = w;
  rightTarget.style.width = w;
  const active = [cDomCtrl, singleDomCtrl].filter((c): c is JustifyController => c !== null);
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
  cDomTarget.style.width = w;
  singleDomTarget.style.width = w;
  nativeTarget.style.width = w;
  rightTarget.style.width = w;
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
  }
}
new ResizeObserver(syncWidthMax).observe(specimens);
window.addEventListener('resize', syncWidthMax);
syncWidthMax();

fontSelect.addEventListener('change', () => {
  onFontChange();
  if (document.fonts?.ready) {
    void document.fonts.ready.then(() => {
      setTimeout(updateStats, 80);
    });
  }
});

alternateSelect.addEventListener('change', mountAll);

if (localFontsSupported()) {
  localFontsBtn.addEventListener('click', async () => {
    localFontsBtn.disabled = true;
    fontStatus.textContent = 'Reading local fonts (the browser will ask for permission)…';
    try {
      const locals = await loadLocalArabicFonts();
      for (const src of locals) sources.set(src.key, src);
      buildFontSelect(locals);
      fontStatus.textContent = `Found ${locals.length} local fonts with Arabic glyphs; added to the font menu.`;
    } catch (err) {
      fontStatus.textContent = `Could not read local fonts: ${(err as Error).message}`;
    } finally {
      localFontsBtn.disabled = false;
    }
  });
} else {
  localFontsBtn.disabled = true;
  localFontsBtn.title = 'This browser does not support the Local Font Access API (needs Chromium 103+)';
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
      cDomCtrl?.update({ minSpaceRatio: ratio });
      singleDomCtrl?.update({ minSpaceRatio: ratio });
      updateStats(false);
      scheduleNativeStats();
    });
  }
});

sizeSlider.addEventListener('input', () => {
  sizeValue.textContent = `${sizeSlider.value}px`;
  applyTypographyStyles();
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
  updateChannelBadge();
  updateStats();
});

featureSelect.addEventListener('change', () => {
  customFeatureInput.disabled = featureSelect.value !== 'custom';
  applyTypographyStyles();
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
  updateChannelBadge();
  updateStats();
});

customFeatureInput.addEventListener('input', () => {
  applyTypographyStyles();
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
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
      cDomCtrl?.update({ maxKashidaWidth: maxK });
      singleDomCtrl?.update({ maxKashidaWidth: maxK });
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
// C and E switch the stretch style, as on the showcase
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const t = e.target as HTMLElement;
  if (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
  const key = e.key.toLowerCase();
  if (key === 'c') setStretch('compact');
  else if (key === 'e') setStretch('expansive');
});

xrayToggle.addEventListener('change', () => {
  document.body.setAttribute(
    'data-kashida-xray',
    xrayToggle.checked ? 'true' : 'false'
  );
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

buildFontSelect([]);
populateFeatureOptions(null);
populateAlternateOptions(null);
applyWidthNow();
mountAll();
onFontChange();

// Expose controllers for Playwright E2E inspection
(window as unknown as Record<string, unknown>).__kashidaDebug = {
  getCDomController: () => cDomCtrl,
  getSingleDomController: () => singleDomCtrl,
  remount: mountAll,
  updateStats,
  justify,
};
