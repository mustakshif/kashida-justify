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
 * The web group lists every Google Fonts family with an Arabic subset (59 as of 2026-12),
 * upright default instance only.
 */
export const FONT_CATALOG: FontSource[] = [
  {
    key: 'system',
    label: 'System default (Geeza Pro / fallback)',
    group: 'system',
    cssFamily: '"Geeza Pro", "Noto Naskh Arabic", "Amiri", sans-serif',
  },
  {
    key: 'system-sans',
    label: 'System sans (system-ui / sans-serif)',
    group: 'system',
    cssFamily: 'system-ui, -apple-system, sans-serif',
  },
  {
    ...web('amiri', 'Amiri (classical Naskh · built-in curved kashida)', 'amiri/Amiri-Regular.ttf', 'serif', false),
    cssFamily: '"Amiri", "Geeza Pro", serif',
  },
  {
    ...web('noto', 'Noto Naskh Arabic', 'notonaskharabic/NotoNaskhArabic%5Bwght%5D.ttf', 'serif', false),
    cssFamily: '"Noto Naskh Arabic", "Geeza Pro", serif',
  },
  {
    ...web('cairo', 'Cairo (modern geometric sans)', 'cairo/Cairo%5Bslnt,wght%5D.ttf', 'sans-serif', false),
    cssFamily: '"Cairo", "Geeza Pro", sans-serif',
  },
  web('alanSans', 'Alan Sans (sans)', 'alansans/AlanSans%5Bwght%5D.ttf', 'sans-serif'),
  web('alexandria', 'Alexandria (sans)', 'alexandria/Alexandria%5Bwght%5D.ttf', 'sans-serif'),
  web('alkalami', 'Alkalami (serif)', 'alkalami/Alkalami-Regular.ttf'),
  web('almarai', 'Almarai (sans)', 'almarai/Almarai-Regular.ttf', 'sans-serif'),
  web('alyamama', 'Alyamama (serif)', 'alyamama/Alyamama%5Bwght%5D.ttf'),
  web('amiriQuran', 'Amiri Quran (Naskh · Quranic)', 'amiriquran/AmiriQuran-Regular.ttf'),
  web('arefRuqaa', 'Aref Ruqaa (Ruqʿah)', 'arefruqaa/ArefRuqaa-Regular.ttf'),
  web('arefRuqaaInk', 'Aref Ruqaa Ink (Ruqʿah · color)', 'arefruqaaink/ArefRuqaaInk-Regular.ttf'),
  web('badeenDisplay', 'Badeen Display (display)', 'badeendisplay/BadeenDisplay-Regular.ttf', 'sans-serif'),
  web('balooBhaijaan2', 'Baloo Bhaijaan 2 (display)', 'baloobhaijaan2/BalooBhaijaan2%5Bwght%5D.ttf', 'sans-serif'),
  web('beiruti', 'Beiruti (sans)', 'beiruti/Beiruti%5Bwght%5D.ttf', 'sans-serif'),
  web('blaka', 'Blaka (display)', 'blaka/Blaka-Regular.ttf', 'sans-serif'),
  web('blakaHollow', 'Blaka Hollow (display)', 'blakahollow/BlakaHollow-Regular.ttf', 'sans-serif'),
  web('blakaInk', 'Blaka Ink (display)', 'blakaink/BlakaInk-Regular.ttf', 'sans-serif'),
  web('cairoPlay', 'Cairo Play (sans)', 'cairoplay/CairoPlay%5Bslnt,wght%5D.ttf', 'sans-serif'),
  web('cascadiaCode', 'Cascadia Code (sans)', 'cascadiacode/CascadiaCode%5Bwght%5D.ttf', 'sans-serif'),
  web('cascadiaMono', 'Cascadia Mono (sans)', 'cascadiamono/CascadiaMono%5Bwght%5D.ttf', 'sans-serif'),
  web('changa', 'Changa (sans)', 'changa/Changa%5Bwght%5D.ttf', 'sans-serif'),
  web('elMessiri', 'El Messiri (modern display)', 'elmessiri/ElMessiri%5Bwght%5D.ttf', 'sans-serif'),
  web('estedad', 'Estedad (sans)', 'estedad/Estedad%5Bwght%5D.ttf', 'sans-serif'),
  web('firjar', 'Firjar (sans)', 'firjar/Firjar%5Bwdth,wght%5D.ttf', 'sans-serif'),
  web('fustat', 'Fustat (sans)', 'fustat/Fustat%5Bwght%5D.ttf', 'sans-serif'),
  web('googleSans', 'Google Sans (sans)', 'googlesans/GoogleSans%5BGRAD,opsz,wght%5D.ttf', 'sans-serif'),
  web('gulzar', 'Gulzar (Nastaʿlīq)', 'gulzar/Gulzar-Regular.ttf'),
  web('handjet', 'Handjet (display)', 'handjet/Handjet%5BELGR,ELSH,wght%5D.ttf', 'sans-serif'),
  web('harmattan', 'Harmattan (SIL · West African Ajami)', 'harmattan/Harmattan-Regular.ttf', 'sans-serif'),
  web('plexArabic', 'IBM Plex Sans Arabic (sans)', 'ibmplexsansarabic/IBMPlexSansArabic-Regular.ttf', 'sans-serif'),
  web('jomhuria', 'Jomhuria (display)', 'jomhuria/Jomhuria-Regular.ttf', 'sans-serif'),
  web('katibeh', 'Katibeh (display)', 'katibeh/Katibeh-Regular.ttf', 'sans-serif'),
  web('kufam', 'Kufam (Kufi)', 'kufam/Kufam%5Bwght%5D.ttf', 'sans-serif'),
  web('lalezar', 'Lalezar (sans)', 'lalezar/Lalezar-Regular.ttf', 'sans-serif'),
  web('lateef', 'Lateef (SIL Naskh · Sindhi/Urdu)', 'lateef/Lateef-Regular.ttf'),
  web('lemonada', 'Lemonada (display)', 'lemonada/Lemonada%5Bwght%5D.ttf', 'sans-serif'),
  web('mada', 'Mada (sans)', 'mada/Mada%5Bwght%5D.ttf', 'sans-serif'),
  web('marhey', 'Marhey (display)', 'marhey/Marhey%5Bwght%5D.ttf', 'sans-serif'),
  web('markazi', 'Markazi Text (Naskh text)', 'markazitext/MarkaziText%5Bwght%5D.ttf'),
  web('mirza', 'Mirza (Naskh display)', 'mirza/Mirza-Regular.ttf'),
  web('notoKufi', 'Noto Kufi Arabic (Kufi)', 'notokufiarabic/NotoKufiArabic%5Bwght%5D.ttf', 'sans-serif'),
  web('nastaliq', 'Noto Nastaliq Urdu (Nastaʿlīq)', 'notonastaliqurdu/NotoNastaliqUrdu%5Bwght%5D.ttf'),
  web('notoSans', 'Noto Sans Arabic (sans)', 'notosansarabic/NotoSansArabic%5Bwdth,wght%5D.ttf', 'sans-serif'),
  web('oi', 'Oi (display)', 'oi/Oi-Regular.ttf', 'sans-serif'),
  web('parastoo', 'Parastoo (serif)', 'parastoo/Parastoo%5Bwght%5D.ttf'),
  web('playpenSansArabic', 'Playpen Sans Arabic (handwritten)', 'playpensansarabic/PlaypenSansArabic%5Bwght%5D.ttf', 'sans-serif'),
  web('qahiri', 'Qahiri (sans)', 'qahiri/Qahiri-Regular.ttf', 'sans-serif'),
  web('rakkas', 'Rakkas (display)', 'rakkas/Rakkas-Regular.ttf', 'sans-serif'),
  web('readex', 'Readex Pro (sans)', 'readexpro/ReadexPro%5BHEXP,wght%5D.ttf', 'sans-serif'),
  web('reemKufi', 'Reem Kufi (Kufi)', 'reemkufi/ReemKufi%5Bwght%5D.ttf', 'sans-serif'),
  web('reemKufiFun', 'Reem Kufi Fun (Kufi)', 'reemkufifun/ReemKufiFun%5Bwght%5D.ttf', 'sans-serif'),
  web('reemKufiInk', 'Reem Kufi Ink (Kufi · color)', 'reemkufiink/ReemKufiInk-Regular.ttf', 'sans-serif'),
  web('rubik', 'Rubik (sans)', 'rubik/Rubik%5Bwght%5D.ttf', 'sans-serif'),
  web('ruwudu', 'Ruwudu (serif)', 'ruwudu/Ruwudu-Regular.ttf'),
  web('scheherazade', 'Scheherazade New (SIL Naskh)', 'scheherazadenew/ScheherazadeNew-Regular.ttf'),
  web('tajawal', 'Tajawal (sans)', 'tajawal/Tajawal-Regular.ttf', 'sans-serif'),
  web('vazirmatn', 'Vazirmatn (Persian sans)', 'vazirmatn/Vazirmatn%5Bwght%5D.ttf', 'sans-serif'),
  web('vibes', 'Vibes (display)', 'vibes/Vibes-Regular.ttf', 'sans-serif'),
  web('zain', 'Zain (sans)', 'zain/Zain-Regular.ttf', 'sans-serif'),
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

/** Whether queryLocalFonts() has populated the font blobs used for feature inspection. */
export function hasLocalFaces(): boolean {
  return localFaces.size > 0;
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

/** Builds a FontSource for an installed family (also used to restore the cached list). */
export function localFontSource(family: string): FontSource {
  return {
    key: `local:${family}`,
    label: family,
    group: 'local',
    cssFamily: `"${family.replace(/["\\]/g, '')}", "Geeza Pro", sans-serif`,
    localFamily: family,
  };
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
    .map((family) => localFontSource(family));
}
