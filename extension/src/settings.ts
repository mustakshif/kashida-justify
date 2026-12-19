/** Default priority-ordered OpenType alternate tags tried when `alternates` is enabled. */
export const DEFAULT_ALTERNATE_FEATURES = ['jalt', 'cswh', 'swsh'] as const;

/** Per-site settings, kept in `storage.local` under `sites`, keyed by origin. */
export interface SiteSettings {
  /** 'c-dom' keeps selection and copying clean; 'single-dom' is lighter. */
  mode: 'c-dom' | 'single-dom';
  /** 'compact' keeps word spacing tight; 'expansive' stretches more with kashida. */
  stretchStyle: 'compact' | 'expansive';
  /** Hang edge punctuation past the margins, as the library does by default. */
  hangingPunctuation: boolean;
  /** Enable calligraphic alternates (jalt, cswh, swsh) where the font widens a word. */
  alternates?: boolean;
  /** Also take over paragraphs the site sets flush right, not only justified ones. */
  includeStart: boolean;
}

export type SiteMap = Record<string, SiteSettings>;

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  mode: 'c-dom',
  stretchStyle: 'compact',
  hangingPunctuation: true,
  alternates: false,
  includeStart: false,
};

/** The storage key of the site map. */
export const SITES_KEY = 'sites';

/**
 * Every site, granted once from the popup so switching a site on needs no prompt of its
 * own. The manifest lists the same patterns under optional_host_permissions.
 */
export const ALL_SITES = ['http://*/*', 'https://*/*'];

/** Match pattern covering every page of `origin`. */
export function originPattern(origin: string): string {
  return `${origin}/*`;
}

/** The origin the extension can be switched on for, or null (browser pages, files). */
export function siteOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}
