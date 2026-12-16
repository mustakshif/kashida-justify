/**
 * Minimal OpenType inspector for the playground: lists a font's GSUB/GPOS feature tags
 * (split into those reachable from the Arabic script and the rest), resolves stylistic-set
 * and character-variant UI names, and checks Arabic glyph coverage via `cmap`.
 * Supports TTF/OTF, TTC (first face or a chosen index) and WOFF 1.0. WOFF2 is not supported.
 *
 * Playground-only: the library itself never sniffs or enables features (AGENTS.md rule 6).
 */

export interface FontFeature {
  tag: string;
  /** Font-provided UI name for ssXX / cvXX, if any */
  uiName: string | null;
  /** Reachable from the `arab` script's language systems */
  arabic: boolean;
  /** Has GSUB lookups reachable from the `arab` script: it can change Arabic glyphs */
  arabicGsub: boolean;
  tables: Array<'GSUB' | 'GPOS'>;
}

export interface FontInspection {
  features: FontFeature[];
  hasArabic: boolean;
  familyName: string | null;
  /** Apple Advanced Typography layout (`morx`) instead of / besides OpenType GSUB */
  aat: boolean;
}

interface TableRecord {
  offset: number;
  length: number;
}

function tagAt(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Returns a plain sfnt buffer (unwrapping WOFF / TTC) plus its table directory. */
async function readSfnt(
  buffer: ArrayBuffer,
  faceIndex: number
): Promise<{ view: DataView; tables: Map<string, TableRecord> }> {
  let view = new DataView(buffer);
  const signature = tagAt(view, 0);

  if (signature === 'wOFF') {
    const numTables = view.getUint16(12);
    const tables = new Map<string, TableRecord>();
    const chunks: Array<{ tag: string; data: Uint8Array }> = [];
    for (let i = 0; i < numTables; i++) {
      const rec = 44 + i * 20;
      const tag = tagAt(view, rec);
      const offset = view.getUint32(rec + 4);
      const compLength = view.getUint32(rec + 8);
      const origLength = view.getUint32(rec + 12);
      const raw = new Uint8Array(buffer, offset, compLength);
      chunks.push({ tag, data: compLength < origLength ? await inflate(raw) : raw });
    }
    // Lay the decompressed tables out back to back in a fresh buffer
    const total = chunks.reduce((sum, c) => sum + c.data.length, 0);
    const out = new Uint8Array(total);
    let cursor = 0;
    for (const c of chunks) {
      out.set(c.data, cursor);
      tables.set(c.tag, { offset: cursor, length: c.data.length });
      cursor += c.data.length;
    }
    return { view: new DataView(out.buffer), tables };
  }

  if (signature === 'wOF2') {
    throw new Error('WOFF2 is not supported by the playground inspector');
  }

  let base = 0;
  if (signature === 'ttcf') {
    const numFonts = view.getUint32(8);
    base = view.getUint32(12 + 4 * Math.min(faceIndex, numFonts - 1));
  }
  const numTables = view.getUint16(base + 4);
  const tables = new Map<string, TableRecord>();
  for (let i = 0; i < numTables; i++) {
    const rec = base + 12 + i * 16;
    tables.set(tagAt(view, rec), {
      offset: view.getUint32(rec + 8),
      length: view.getUint32(rec + 12),
    });
  }
  view = new DataView(buffer);
  return { view, tables };
}

function readNames(view: DataView, table: TableRecord | undefined): Map<number, string> {
  const names = new Map<number, string>();
  if (!table) return names;
  const t = table.offset;
  const count = view.getUint16(t + 2);
  const storage = t + view.getUint16(t + 4);
  const ranked = new Map<number, { rank: number; value: string }>();

  for (let i = 0; i < count; i++) {
    const rec = t + 6 + i * 12;
    const platform = view.getUint16(rec);
    const encoding = view.getUint16(rec + 2);
    const language = view.getUint16(rec + 4);
    const nameId = view.getUint16(rec + 6);
    const length = view.getUint16(rec + 8);
    const offset = storage + view.getUint16(rec + 10);

    let value: string;
    let rank: number;
    if (platform === 3 || platform === 0) {
      let s = '';
      for (let k = 0; k + 1 < length; k += 2) {
        s += String.fromCharCode(view.getUint16(offset + k));
      }
      value = s;
      rank = platform === 3 && language === 0x409 ? 0 : 2;
    } else if (platform === 1 && encoding === 0) {
      let s = '';
      for (let k = 0; k < length; k++) s += String.fromCharCode(view.getUint8(offset + k));
      value = s;
      rank = language === 0 ? 1 : 3; // Mac Roman, English first
    } else {
      continue;
    }
    const prev = ranked.get(nameId);
    if (!prev || rank < prev.rank) ranked.set(nameId, { rank, value });
  }
  for (const [id, { value }] of ranked) names.set(id, value);
  return names;
}

/** Feature indices reachable from the `arab` script (default + every language system). */
function arabicFeatureIndices(view: DataView, tableOffset: number): Set<number> {
  const result = new Set<number>();
  const scriptList = tableOffset + view.getUint16(tableOffset + 4);
  const scriptCount = view.getUint16(scriptList);
  for (let i = 0; i < scriptCount; i++) {
    const rec = scriptList + 2 + i * 6;
    if (tagAt(view, rec) !== 'arab') continue;
    const script = scriptList + view.getUint16(rec + 4);
    const langSysOffsets: number[] = [];
    const defaultOffset = view.getUint16(script);
    if (defaultOffset) langSysOffsets.push(script + defaultOffset);
    const langCount = view.getUint16(script + 2);
    for (let k = 0; k < langCount; k++) {
      langSysOffsets.push(script + view.getUint16(script + 4 + k * 6 + 4));
    }
    for (const ls of langSysOffsets) {
      const required = view.getUint16(ls + 2);
      if (required !== 0xffff) result.add(required);
      const n = view.getUint16(ls + 4);
      for (let k = 0; k < n; k++) result.add(view.getUint16(ls + 6 + k * 2));
    }
  }
  return result;
}

function hasArabicGlyphs(view: DataView, table: TableRecord | undefined): boolean {
  if (!table) return false;
  const t = table.offset;
  const count = view.getUint16(t + 2);
  const probes = [0x0628, 0x0646]; // ب ن
  for (let i = 0; i < count; i++) {
    const rec = t + 4 + i * 8;
    const platform = view.getUint16(rec);
    const encoding = view.getUint16(rec + 2);
    if (!(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue;
    const sub = t + view.getUint32(rec + 4);
    const format = view.getUint16(sub);
    if (format === 4) {
      const segX2 = view.getUint16(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      if (
        probes.every((cp) => {
          for (let s = 0; s < segX2; s += 2) {
            if (view.getUint16(ends + s) >= cp) return view.getUint16(starts + s) <= cp;
          }
          return false;
        })
      ) {
        return true;
      }
    } else if (format === 12) {
      const groups = view.getUint32(sub + 12);
      if (
        probes.every((cp) => {
          for (let g = 0; g < groups; g++) {
            const rec2 = sub + 16 + g * 12;
            if (view.getUint32(rec2) <= cp && cp <= view.getUint32(rec2 + 4)) return true;
          }
          return false;
        })
      ) {
        return true;
      }
    }
  }
  return false;
}

export async function inspectFont(buffer: ArrayBuffer, faceIndex = 0): Promise<FontInspection> {
  const { view, tables } = await readSfnt(buffer, faceIndex);
  const names = readNames(view, tables.get('name'));
  const byTag = new Map<string, FontFeature>();

  for (const tableTag of ['GSUB', 'GPOS'] as const) {
    const rec = tables.get(tableTag);
    if (!rec) continue;
    const t = rec.offset;
    const arabic = arabicFeatureIndices(view, t);
    const featureList = t + view.getUint16(t + 6);
    const count = view.getUint16(featureList);
    for (let i = 0; i < count; i++) {
      const fr = featureList + 2 + i * 6;
      const tag = tagAt(view, fr);
      const feature = featureList + view.getUint16(fr + 4);
      let uiName: string | null = null;
      const paramsOffset = view.getUint16(feature);
      if (paramsOffset && /^(ss\d\d|cv\d\d)$/.test(tag)) {
        // ssXX: {version, UINameID}; cvXX: {format, featUiLabelNameID} — both at +2
        uiName = names.get(view.getUint16(feature + paramsOffset + 2)) ?? null;
      }
      const existing = byTag.get(tag);
      const arabicGsub = tableTag === 'GSUB' && arabic.has(i);
      if (existing) {
        existing.arabic ||= arabic.has(i);
        existing.arabicGsub ||= arabicGsub;
        existing.uiName ??= uiName;
        if (!existing.tables.includes(tableTag)) existing.tables.push(tableTag);
      } else {
        byTag.set(tag, { tag, uiName, arabic: arabic.has(i), arabicGsub, tables: [tableTag] });
      }
    }
  }

  return {
    features: Array.from(byTag.values()).sort((a, b) => a.tag.localeCompare(b.tag)),
    hasArabic: hasArabicGlyphs(view, tables.get('cmap')),
    familyName: names.get(16) ?? names.get(1) ?? null,
    aat: tables.has('morx'),
  };
}

/** Short Chinese descriptions of registered feature tags relevant to Arabic typesetting. */
export const FEATURE_DESCRIPTIONS: Record<string, string> = {
  aalt: '全部替代字形',
  calt: '上下文替代',
  ccmp: '字形组合/分解',
  clig: '上下文连字',
  cswh: '上下文花饰',
  curs: '草书连笔附着',
  dlig: '自由连字',
  dnom: '分母',
  fina: '词尾形',
  init: '词首形',
  isol: '独立形',
  jalt: '对齐替代（拉长变体）',
  kern: '字偶距',
  liga: '标准连字',
  locl: '本地化形式',
  mark: '音标定位',
  medi: '词中形',
  mkmk: '音标叠放',
  numr: '分子',
  ordn: '序数',
  pnum: '比例数字',
  rlig: '必需连字',
  rtlm: '从右到左镜像',
  salt: '风格替代',
  swsh: '花饰',
  tnum: '等宽数字',
};

/** Tags worth offering as `alternateFeatures` (width-gaining alternate candidates), in priority order. */
export const ALTERNATE_CANDIDATE_TAGS = ['jalt', 'cswh', 'swsh', 'salt'];

export function describeFeature(f: FontFeature): string {
  if (f.uiName) return f.uiName;
  if (/^ss\d\d$/.test(f.tag)) return `风格集 ${Number(f.tag.slice(2))}`;
  if (/^cv\d\d$/.test(f.tag)) return `字符变体 ${Number(f.tag.slice(2))}`;
  return FEATURE_DESCRIPTIONS[f.tag] ?? '';
}
