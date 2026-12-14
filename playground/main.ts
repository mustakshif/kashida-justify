import {
  extractStyleProfile,
  justify,
  type JustifyController,
} from '../src/index';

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

interface FontConfig {
  cssFamily: string;
  features: Array<{ value: string; label: string }>;
}

const FONTS: Record<string, FontConfig> = {
  system: {
    cssFamily: '"Geeza Pro", "Noto Naskh Arabic", "Amiri", sans-serif',
    features: [
      { value: 'normal', label: 'normal（系统默认特性）' },
      { value: 'custom', label: '自定义 font-feature-settings…' },
    ],
  },
  amiri: {
    cssFamily: '"Amiri", "Geeza Pro", serif',
    features: [
      { value: 'normal', label: 'normal（默认启用曲线 Kashida）' },
      { value: '"ss01" 1', label: '"ss01" 1（Amiri: 降低 ر/و 后 ب 点位）' },
      { value: '"ss02" 1', label: '"ss02" 1（Amiri: 词中 م+ا 传统变体）' },
      { value: '"ss05" 1', label: '"ss05" 1（Amiri: ك+ل 传统连笔）' },
      { value: '"ss07" 1', label: '"ss07" 1（Amiri: 关闭曲线 Kashida 退回直线）' },
      { value: 'custom', label: '自定义 font-feature-settings…' },
    ],
  },
  noto: {
    cssFamily: '"Noto Naskh Arabic", "Geeza Pro", serif',
    features: [
      { value: 'normal', label: 'normal（标准连写与定位特性）' },
      { value: 'custom', label: '自定义 font-feature-settings…' },
    ],
  },
  cairo: {
    cssFamily: '"Cairo", "Geeza Pro", sans-serif',
    features: [
      { value: 'normal', label: 'normal（标准几何连写特性）' },
      { value: 'custom', label: '自定义 font-feature-settings…' },
    ],
  },
};

const cDomTarget = document.getElementById('cDomTarget')!;
const singleDomTarget = document.getElementById('singleDomTarget')!;
const nativeTarget = document.getElementById('nativeTarget')!;

const cDomStats = document.getElementById('cDomStats')!;
const singleDomStats = document.getElementById('singleDomStats')!;
const nativeStats = document.getElementById('nativeStats')!;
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
const tatweelSlider = document.getElementById(
  'tatweelSlider'
) as HTMLInputElement;
const tatweelValue = document.getElementById('tatweelValue')!;
const xrayToggle = document.getElementById('xrayToggle') as HTMLInputElement;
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
  let maxRatio = 1;
  for (const line of lines) {
    for (const opt of line.selectedOptions) {
      if (opt !== null) stretchedWords++;
    }
    if (!line.isLastLine && line.spaceRatio > maxRatio) {
      maxRatio = line.spaceRatio;
    }
  }
  return `${lines.length} 行 · ${stretchedWords} 词延伸 · 最大词距 ${maxRatio.toFixed(2)}×`;
}

function updateStats(): void {
  cDomStats.textContent = formatControllerStats(cDomCtrl);
  singleDomStats.textContent = formatControllerStats(singleDomCtrl);
  const nativeLineCount = countRenderedLines(nativeTarget);
  nativeStats.textContent = `${nativeLineCount} 行`;

  const prof = extractStyleProfile(cDomTarget);
  channelBadge.textContent = prof.needsDomSandbox
    ? `测宽通道: DOM Sandbox (${prof.fontFeatureSettings})`
    : '测宽通道: Offscreen Canvas';
}

function populateFeatureOptions(): void {
  const fontKey = fontSelect.value;
  const cfg = FONTS[fontKey] ?? FONTS.system!;
  featureSelect.innerHTML = '';
  for (const feat of cfg.features) {
    const opt = document.createElement('option');
    opt.value = feat.value;
    opt.textContent = feat.label;
    featureSelect.appendChild(opt);
  }
  customFeatureInput.style.display = 'none';
}

function resolveFeatureSetting(): string {
  if (featureSelect.value === 'custom') {
    const raw = customFeatureInput.value.trim();
    return raw.length > 0 ? raw : 'normal';
  }
  return featureSelect.value || 'normal';
}

function applyTypographyStyles(): void {
  const cfg = FONTS[fontSelect.value] ?? FONTS.system!;
  const feat = resolveFeatureSetting();
  for (const el of [cDomTarget, singleDomTarget, nativeTarget]) {
    el.style.fontFamily = cfg.cssFamily;
    el.style.fontFeatureSettings = feat;
  }
}

function mountAll(): void {
  cDomCtrl?.destroy();
  singleDomCtrl?.destroy();

  const html = SAMPLES[sampleSelect.value] ?? SAMPLES.richtext!;
  cDomTarget.innerHTML = html;
  singleDomTarget.innerHTML = html;
  nativeTarget.innerHTML = html;

  applyTypographyStyles();

  const maxTatweels = Number(tatweelSlider.value);
  tatweelValue.textContent = String(maxTatweels);

  cDomCtrl = justify(cDomTarget, {
    mode: 'c-dom',
    maxTatweelsPerWord: maxTatweels,
    onLayout: () => updateStats(),
  });
  singleDomCtrl = justify(singleDomTarget, {
    mode: 'single-dom',
    maxTatweelsPerWord: maxTatweels,
    onLayout: () => updateStats(),
  });

  updateStats();
}

function applyWidth(): void {
  const w = `${widthSlider.value}px`;
  widthValue.textContent = w;
  cDomTarget.style.width = w;
  singleDomTarget.style.width = w;
  nativeTarget.style.width = w;
  cDomCtrl?.relayout();
  singleDomCtrl?.relayout();
  updateStats();
}

widthSlider.addEventListener('input', applyWidth);

fontSelect.addEventListener('change', () => {
  populateFeatureOptions();
  applyTypographyStyles();
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
  updateStats();
  if (document.fonts?.ready) {
    void document.fonts.ready.then(() => {
      setTimeout(updateStats, 80);
    });
  }
});

sampleSelect.addEventListener('change', mountAll);

featureSelect.addEventListener('change', () => {
  customFeatureInput.style.display =
    featureSelect.value === 'custom' ? 'inline-block' : 'none';
  applyTypographyStyles();
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
  updateStats();
});

customFeatureInput.addEventListener('input', () => {
  applyTypographyStyles();
  cDomCtrl?.reprepare();
  singleDomCtrl?.reprepare();
  updateStats();
});

tatweelSlider.addEventListener('input', mountAll);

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
    setTimeout(updateStats, 50);
  });
}

populateFeatureOptions();
applyWidth();
mountAll();

// Expose controllers for Playwright E2E inspection
(window as unknown as Record<string, unknown>).__kashidaDebug = {
  getCDomController: () => cDomCtrl,
  getSingleDomController: () => singleDomCtrl,
  remount: mountAll,
  updateStats,
  justify,
};
