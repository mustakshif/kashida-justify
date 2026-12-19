import { ALL_SITES, DEFAULT_SITE_SETTINGS, originPattern, siteOrigin, type SiteSettings } from './settings';
import {
  clearPendingEnable,
  completePendingEnable,
  notePendingEnable,
  readPrefs,
  readSites,
  writePrefs,
  writeSite,
} from './sites';
import { ext, type StatusReply } from './webext';

const siteEl = document.getElementById('site')!;
const enabledEl = document.getElementById('enabled') as HTMLInputElement;
const optionsEl = document.getElementById('options') as HTMLFieldSetElement;
const modeEl = document.getElementById('mode') as HTMLInputElement;
const stretchStyleEl = document.getElementById('stretchStyle') as HTMLInputElement;
const hangingEl = document.getElementById('hangingPunctuation') as HTMLInputElement;
const alternatesEl = document.getElementById('alternates') as HTMLInputElement;
const includeStartEl = document.getElementById('includeStart') as HTMLInputElement;
const statusEl = document.getElementById('status')!;
const allowAllEl = document.getElementById('allowAll') as HTMLButtonElement;
const allowAllNoteEl = document.getElementById('allowAllNote')!;

function hasAllSites(): Promise<boolean> {
  return ext.permissions.contains({ origins: ALL_SITES });
}

function showAllSites(granted: boolean): void {
  allowAllEl.hidden = granted;
  allowAllNoteEl.textContent = granted
    ? 'Allowed on all sites: switching a site on asks nothing more. Each site stays off until you switch it on.'
    : 'Or allow once, and switch sites on without a prompt each time.';
}

/** Asks for every site at once, straight from the click. */
allowAllEl.addEventListener('click', () => {
  void ext.permissions.request({ origins: ALL_SITES }).then(showAllSites);
});

/** The site switch, and the options: those keep their values whether the site is on or off. */
function show(enabled: boolean, s: SiteSettings): void {
  enabledEl.checked = enabled;
  modeEl.checked = s.mode === 'c-dom';
  stretchStyleEl.checked = s.stretchStyle === 'expansive';
  hangingEl.checked = s.hangingPunctuation !== false;
  alternatesEl.checked = s.alternates === true;
  includeStartEl.checked = s.includeStart;
}

function currentOptions(): SiteSettings {
  return {
    mode: modeEl.checked ? 'c-dom' : 'single-dom',
    stretchStyle: stretchStyleEl.checked ? 'expansive' : 'compact',
    hangingPunctuation: hangingEl.checked,
    alternates: alternatesEl.checked,
    includeStart: includeStartEl.checked,
  };
}

/** Asks the page how many paragraphs it justifies (the content script answers). */
async function refreshStatus(tabId: number): Promise<void> {
  if (!enabledEl.checked) {
    statusEl.textContent = '';
    return;
  }
  try {
    const reply = (await ext.tabs.sendMessage(tabId, { type: 'status' })) as StatusReply | undefined;
    const n = reply?.count ?? 0;
    statusEl.textContent =
      n === 0
        ? 'No qualifying Arabic paragraphs on this page.'
        : `${n} paragraph${n === 1 ? '' : 's'} justified.`;
  } catch {
    statusEl.textContent = 'Reload the page to apply.';
  }
}

async function main(): Promise<void> {
  showAllSites(await hasAllSites());
  // The tab's URL is readable through activeTab: opening the popup grants it for this tab
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  const origin = siteOrigin(tab?.url);
  const tabId = tab?.id;
  if (!origin || tabId === undefined) {
    siteEl.textContent = 'Not available on this page.';
    enabledEl.disabled = true;
    optionsEl.disabled = true;
    show(false, DEFAULT_SITE_SETTINGS);
    return;
  }
  siteEl.textContent = new URL(origin).host;
  // Stored as on but its permission withdrawn in the browser's settings: it is off
  const stored = (await readSites())[origin];
  const permitted = await ext.permissions.contains({ origins: [originPattern(origin)] });
  show(!!stored && permitted, (await readPrefs(origin)) ?? stored ?? DEFAULT_SITE_SETTINGS);
  void refreshStatus(tabId);

  enabledEl.addEventListener('change', () => {
    if (enabledEl.checked) {
      const settings = currentOptions();
      // Left for the background worker, which finishes the job if the prompt closes the popup
      notePendingEnable(origin, tabId, settings);
      // The permission request must come straight from the click, before any await. With
      // every site allowed it resolves at once, without a prompt
      void ext.permissions.request({ origins: [originPattern(origin)] }).then(async (granted) => {
        if (!granted) {
          await clearPendingEnable();
          enabledEl.checked = false;
          return;
        }
        await completePendingEnable();
        setTimeout(() => void refreshStatus(tabId), 300);
      });
    } else {
      // The content script restores the page when it sees the site removed
      void writeSite(origin, null).then(async () => {
        statusEl.textContent = '';
        // Give back this site's own grant; one for every site stays until withdrawn there
        if (!(await hasAllSites())) {
          await ext.permissions.remove({ origins: [originPattern(origin)] });
        }
      });
    }
  });

  const onOptionChange = (): void => {
    const settings = currentOptions();
    void writePrefs(origin, settings);
    // While the site is off they are only remembered; while on, the page rebuilds with them
    if (!enabledEl.checked) return;
    void writeSite(origin, settings).then(() => {
      setTimeout(() => void refreshStatus(tabId), 300);
    });
  };
  modeEl.addEventListener('change', onOptionChange);
  stretchStyleEl.addEventListener('change', onOptionChange);
  hangingEl.addEventListener('change', onOptionChange);
  alternatesEl.addEventListener('change', onOptionChange);
  includeStartEl.addEventListener('change', onOptionChange);
}

void main();
