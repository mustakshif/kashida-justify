// Keeps one registered content script whose matches are the sites switched on, and shows
// the toolbar icon in colour on the tabs the content script is justifying.
import { SITES_KEY, originPattern, type SiteMap } from './settings';
import { completePendingEnable } from './sites';
import { ext, type Message, type StatusReply } from './webext';

const SCRIPT_ID = 'kashida-sites';

async function syncRegistration(): Promise<void> {
  const items = await ext.storage.local.get(SITES_KEY);
  const sites = (items[SITES_KEY] ?? {}) as SiteMap;
  // A site whose permission the user withdrew in the browser's settings stays off
  const matches: string[] = [];
  for (const origin of Object.keys(sites)) {
    const pattern = originPattern(origin);
    if (await ext.permissions.contains({ origins: [pattern] })) matches.push(pattern);
  }
  const existing = await ext.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (existing.length > 0) await ext.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  if (matches.length === 0) return;
  await ext.scripting.registerContentScripts([
    {
      id: SCRIPT_ID,
      matches,
      js: ['content.js'],
      runAt: 'document_idle',
      allFrames: false,
      persistAcrossSessions: true,
    },
  ]);
}

let syncing: Promise<void> = Promise.resolve();
function queueSync(): void {
  // One registration change at a time: two overlapping syncs would register the id twice
  syncing = syncing.then(syncRegistration).catch((err) => console.error('kashida-justify:', err));
}

ext.runtime.onInstalled.addListener(queueSync);
ext.runtime.onStartup.addListener(queueSync);
ext.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[SITES_KEY]) queueSync();
});
// Granted from a prompt that closed the popup: switch on the site it was asked for. Or
// granted or withdrawn outside the popup (the browser's own extension settings)
ext.permissions.onAdded.addListener(() => {
  void completePendingEnable().finally(queueSync);
});
ext.permissions.onRemoved.addListener(queueSync);

/** The toolbar icon: in colour on a tab being justified, grey everywhere else. */
function iconPaths(active: boolean): Record<string, string> {
  const suffix = active ? '' : '-off';
  return { '16': `icons/icon-16${suffix}.png`, '32': `icons/icon-32${suffix}.png` };
}

// Set per tab: back to grey when the tab loads a page, in colour once the content script runs
ext.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') void ext.action.setIcon({ tabId, path: iconPaths(false) });
  // An in-page navigation (pushState, a hash) reports loading too, yet keeps the content
  // script running and silent: ask it. After a real load nothing answers yet, and the
  // script's own message colours the icon once it runs
  if (change.status === 'complete') {
    ext.tabs
      .sendMessage(tabId, { type: 'status' })
      .then((reply) => {
        if ((reply as StatusReply | undefined)?.active) {
          void ext.action.setIcon({ tabId, path: iconPaths(true) });
        }
      })
      .catch(() => {});
  }
});

ext.runtime.onMessage.addListener((message, sender) => {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return;
  const m = message as Message;
  if (m.type === 'active' || m.type === 'inactive') {
    void ext.action.setIcon({ tabId, path: iconPaths(m.type === 'active') });
  }
});
