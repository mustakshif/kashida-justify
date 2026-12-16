// Reading and writing the sites switched on, shared by the popup and the background worker.
import { SITES_KEY, originPattern, type SiteMap, type SiteSettings } from './settings';
import { ext } from './webext';

export async function readSites(): Promise<SiteMap> {
  const items = await ext.storage.local.get(SITES_KEY);
  return (items[SITES_KEY] ?? {}) as SiteMap;
}

export async function writeSite(origin: string, settings: SiteSettings | null): Promise<void> {
  const sites = await readSites();
  if (settings) sites[origin] = settings;
  else delete sites[origin];
  await ext.storage.local.set({ [SITES_KEY]: sites });
}

/**
 * The options last chosen for each site, kept apart from the sites switched on: switching a
 * site off and on again keeps them, and they can be set while the site is off.
 */
const PREFS_KEY = 'prefs';

export async function readPrefs(origin: string): Promise<SiteSettings | undefined> {
  const items = await ext.storage.local.get(PREFS_KEY);
  return ((items[PREFS_KEY] ?? {}) as SiteMap)[origin];
}

export async function writePrefs(origin: string, settings: SiteSettings): Promise<void> {
  const items = await ext.storage.local.get(PREFS_KEY);
  const prefs = (items[PREFS_KEY] ?? {}) as SiteMap;
  prefs[origin] = settings;
  await ext.storage.local.set({ [PREFS_KEY]: prefs });
}

/**
 * A site the user switched on whose permission prompt is still open. The browser closes the
 * popup when it shows the prompt, so the popup cannot finish the job itself: it leaves this
 * note first, and the background worker completes it once the permission is granted.
 */
interface PendingEnable {
  origin: string;
  tabId: number;
  settings: SiteSettings;
  at: number;
}

const PENDING_KEY = 'pendingEnable';
/** Long enough to read and answer the prompt. */
const PENDING_MAX_AGE_MS = 5 * 60 * 1000;

export function notePendingEnable(origin: string, tabId: number, settings: SiteSettings): void {
  const pending: PendingEnable = { origin, tabId, settings, at: Date.now() };
  void ext.storage.local.set({ [PENDING_KEY]: pending });
}

export async function clearPendingEnable(): Promise<void> {
  await ext.storage.local.set({ [PENDING_KEY]: null });
}

/**
 * Switches the pending site on once its permission is in place: stores it (the registration
 * covers its later pages) and justifies the tab it was switched on from right away.
 * Returns whether it did.
 */
export async function completePendingEnable(): Promise<boolean> {
  const items = await ext.storage.local.get(PENDING_KEY);
  const pending = items[PENDING_KEY] as PendingEnable | null | undefined;
  if (!pending || Date.now() - pending.at > PENDING_MAX_AGE_MS) return false;
  if (!(await ext.permissions.contains({ origins: [originPattern(pending.origin)] }))) return false;
  await clearPendingEnable();
  await writeSite(pending.origin, pending.settings);
  // The content script ignores a second injection, should the popup still be open too
  await ext.scripting
    .executeScript({ target: { tabId: pending.tabId }, files: ['content.js'] })
    .catch(() => {});
  return true;
}
