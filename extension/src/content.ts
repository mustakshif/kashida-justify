// Runs in the pages of the sites switched on: registered for their origins by the background
// worker, and injected once by the popup into the tab it was switched on from.
import { SITES_KEY, type SiteMap, type SiteSettings } from './settings';
import { startSiteJustifier, type SiteJustifier } from './site-justifier';
import { ext, type Message, type StatusReply } from './webext';

const FLAG = '__kashidaJustifyExtension';
const scope = globalThis as typeof globalThis & { [FLAG]?: true };

if (!scope[FLAG]) {
  scope[FLAG] = true;
  const origin = location.origin;
  let justifier: SiteJustifier | null = null;
  let current = '';

  function apply(settings: SiteSettings | undefined): void {
    const key = settings ? JSON.stringify(settings) : '';
    if (key === current) return;
    current = key;
    justifier?.stop();
    justifier = settings ? startSiteJustifier(document, settings) : null;
    const message: Message = justifier
      ? { type: 'active', count: justifier.count }
      : { type: 'inactive' };
    void ext.runtime.sendMessage(message).catch(() => {});
  }

  function sitesFrom(value: unknown): SiteMap {
    return (value && typeof value === 'object' ? value : {}) as SiteMap;
  }

  void ext.storage.local.get(SITES_KEY).then((items) => apply(sitesFrom(items[SITES_KEY])[origin]));

  // Switched off, or options changed, from the popup: restore or rebuild without a reload
  ext.storage.onChanged.addListener((changes, area) => {
    const change = changes[SITES_KEY];
    if (area === 'local' && change) apply(sitesFrom(change.newValue)[origin]);
  });

  ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if ((message as Message).type !== 'status') return;
    const reply: StatusReply = { active: justifier !== null, count: justifier?.count ?? 0 };
    sendResponse(reply);
  });
}
