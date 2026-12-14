import { inspectFont, type FontInspection } from './font-features';

const GOOGLE_FONTS_RAW = 'https://raw.githubusercontent.com/google/fonts/main/ofl';

export interface FontSource {
  key: string;
  label: string;
  group: 'system' | 'web' | 'local';
  /** CSS font-family value applied to the panels */
  cssFamily: string;
  /** Full TTF used for feature inspection (and for rendering when `register` is set) */
  ttfUrl?: string;
  /** Register the TTF via FontFace (fonts not covered by the page's Google Fonts <link>) */
  register?: boolean;
  /** Local font family name (Local Font Access API) */
  localFamily?: string;
}

function web(
  key: string,
  label: string,
  path: string,
  fallback = 'serif',
  register = true
): FontSource {
  const alias = `KJ ${key}`;
  return {
    key,
    label,
    group: 'web',
    cssFamily: register ? `"${alias}", "Geeza Pro", ${fallback}` : '',
    ttfUrl: `${GOOGLE_FONTS_RAW}/${path}`,
    register,
  };
}

/**
 * Built-in catalog. Amiri / Noto Naskh / Cairo keep rendering through the page's Google
 * Fonts stylesheet (the E2E tests rely on the library noticing those WebFont loads); their
 * full TTF is fetched only to list features. All others are registered from the TTF.
 */
export const FONT_CATALOG: FontSource[] = [
  {
    key: 'system',
    label: '系统默认 (Geeza Pro / Fallback)',
    group: 'system',
    cssFamily: '"Geeza Pro", "Noto Naskh Arabic", "Amiri", sans-serif',
  },
  {
    ...web('amiri', 'Amiri（古典Naskh · 内置曲线Kashida）', 'amiri/Amiri-Regular.ttf', 'serif', false),
    cssFamily: '"Amiri", "Geeza Pro", serif',
  },
  {
    ...web('noto', 'Noto Naskh Arabic', 'notonaskharabic/NotoNaskhArabic%5Bwght%5D.ttf', 'serif', false),
    cssFamily: '"Noto Naskh Arabic", "Geeza Pro", serif',
  },
  {
    ...web('cairo', 'Cairo（现代几何无衬线）', 'cairo/Cairo%5Bslnt,wght%5D.ttf', 'sans-serif', false),
    cssFamily: '"Cairo", "Geeza Pro", sans-serif',
  },
  web('amiriQuran', 'Amiri Quran（Naskh · 古兰经排版）', 'amiriquran/AmiriQuran-Regular.ttf'),
  web('scheherazade', 'Scheherazade New（SIL Naskh）', 'scheherazadenew/ScheherazadeNew-Regular.ttf'),
  web('lateef', 'Lateef（SIL Naskh · 信德/乌尔都）', 'lateef/Lateef-Regular.ttf'),
  web('markazi', 'Markazi Text（Naskh正文）', 'markazitext/MarkaziText%5Bwght%5D.ttf'),
  web('mirza', 'Mirza（Naskh展示）', 'mirza/Mirza-Regular.ttf'),
  web('arefRuqaa', 'Aref Ruqaa（Ruqʿah手写体）', 'arefruqaa/ArefRuqaa-Regular.ttf'),
  web('nastaliq', 'Noto Nastaliq Urdu（Nastaʿlīq）', 'notonastaliqurdu/NotoNastaliqUrdu%5Bwght%5D.ttf'),
  web('gulzar', 'Gulzar（Nastaʿlīq）', 'gulzar/Gulzar-Regular.ttf'),
  web('reemKufi', 'Reem Kufi（Kufi）', 'reemkufi/ReemKufi%5Bwght%5D.ttf', 'sans-serif'),
  web('notoKufi', 'Noto Kufi Arabic（Kufi）', 'notokufiarabic/NotoKufiArabic%5Bwght%5D.ttf', 'sans-serif'),
  web('kufam', 'Kufam（Kufi）', 'kufam/Kufam%5Bwght%5D.ttf', 'sans-serif'),
  web('notoSans', 'Noto Sans Arabic（无衬线）', 'notosansarabic/NotoSansArabic%5Bwdth,wght%5D.ttf', 'sans-serif'),
  web('plexArabic', 'IBM Plex Sans Arabic（无衬线）', 'ibmplexsansarabic/IBMPlexSansArabic-Regular.ttf', 'sans-serif'),
  web('tajawal', 'Tajawal（无衬线）', 'tajawal/Tajawal-Regular.ttf', 'sans-serif'),
  web('vazirmatn', 'Vazirmatn（波斯无衬线）', 'vazirmatn/Vazirmatn%5Bwght%5D.ttf', 'sans-serif'),
  web('readex', 'Readex Pro（无衬线）', 'readexpro/ReadexPro%5BHEXP,wght%5D.ttf', 'sans-serif'),
  web('harmattan', 'Harmattan（SIL · 西非Ajami）', 'harmattan/Harmattan-Regular.ttf', 'sans-serif'),
  web('elMessiri', 'El Messiri（现代展示）', 'elmessiri/ElMessiri%5Bwght%5D.ttf', 'sans-serif'),
  web('katibeh', 'Katibeh（展示）', 'katibeh/Katibeh-Regular.ttf'),
  web('rakkas', 'Rakkas（展示）', 'rakkas/Rakkas-Regular.ttf'),
];

const bufferCache = new Map<string, Promise<ArrayBuffer>>();
const registered = new Map<string, Promise<void>>();
const inspections = new Map<string, Promise<FontInspection>>();

function fetchBuffer(url: string): Promise<ArrayBuffer> {
  let p = bufferCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
      return r.arrayBuffer();
    });
    p.catch(() => bufferCache.delete(url));
    bufferCache.set(url, p);
  }
  return p;
}

/** Makes the font renderable (FontFace from the TTF). No-op for system / CSS-linked / local fonts. */
export function ensureRenderable(src: FontSource): Promise<void> {
  if (!src.register || !src.ttfUrl) return Promise.resolve();
  let p = registered.get(src.key);
  if (!p) {
    p = fetchBuffer(src.ttfUrl).then(async (buf) => {
      const face = new FontFace(`KJ ${src.key}`, buf);
      await face.load();
      document.fonts.add(face);
    });
    p.catch(() => registered.delete(src.key));
    registered.set(src.key, p);
  }
  return p;
}

/** Inspects a catalog or local font's OpenType features (cached). */
export function inspectSource(src: FontSource): Promise<FontInspection | null> {
  let p = inspections.get(src.key);
  if (p) return p;
  if (src.ttfUrl) {
    p = fetchBuffer(src.ttfUrl).then((buf) => inspectFont(buf));
  } else if (src.localFamily) {
    const faces = localFaces.get(src.localFamily) ?? [];
    const face =
      faces.find((f) => /^(regular|normal|book|roman)$/i.test(f.style)) ?? faces[0];
    if (!face) return Promise.resolve(null);
    p = face
      .blob()
      .then((b) => b.arrayBuffer())
      .then((buf) => inspectFont(buf));
  } else {
    return Promise.resolve(null);
  }
  p.catch(() => inspections.delete(src.key));
  inspections.set(src.key, p);
  return p;
}

// ---------------------------------------------------------------------------
// Local fonts (Local Font Access API, Chromium 103+; needs a user gesture + permission)

interface LocalFontData {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob(): Promise<Blob>;
}

const localFaces = new Map<string, LocalFontData[]>();

export function localFontsSupported(): boolean {
  return typeof (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts === 'function';
}

/**
 * True when `family` renders Arabic itself: with the family first in the stack, the width
 * of an Arabic string must not depend on which (different) fallback follows it.
 */
function coversArabic(ctx: CanvasRenderingContext2D, family: string): boolean {
  const sample = 'بسم الله نص عربي';
  const quoted = `"${family.replace(/["\\]/g, '')}"`;
  ctx.font = `20px ${quoted}, Amiri`;
  const a = ctx.measureText(sample).width;
  ctx.font = `20px ${quoted}, Cairo`;
  const b = ctx.measureText(sample).width;
  return Math.abs(a - b) < 0.01;
}

/**
 * Queries installed fonts and returns local FontSources for the families that cover
 * Arabic, sorted by name. Must be called from a user gesture.
 */
export async function loadLocalArabicFonts(): Promise<FontSource[]> {
  const query = (window as unknown as {
    queryLocalFonts: () => Promise<LocalFontData[]>;
  }).queryLocalFonts;
  const all = await query();
  localFaces.clear();
  for (const f of all) {
    const list = localFaces.get(f.family) ?? [];
    list.push(f);
    localFaces.set(f.family, list);
  }

  // The coverage probe needs both fallbacks to be real, distinct Arabic fonts
  await Promise.all([
    document.fonts.load('20px Amiri', 'ب'),
    document.fonts.load('20px Cairo', 'ب'),
  ]);
  const ctx = document.createElement('canvas').getContext('2d')!;

  return Array.from(localFaces.keys())
    .filter((family) => !family.startsWith('.') && coversArabic(ctx, family))
    .sort((a, b) => a.localeCompare(b))
    .map((family) => ({
      key: `local:${family}`,
      label: family,
      group: 'local' as const,
      cssFamily: `"${family.replace(/["\\]/g, '')}", "Geeza Pro", sans-serif`,
      localFamily: family,
    }));
}
