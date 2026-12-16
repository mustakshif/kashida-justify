/**
 * The few WebExtension APIs the extension uses, typed by hand to keep the project free of
 * extra packages. Firefox exposes the promise-based `browser`; Chromium's `chrome` returns
 * promises under Manifest V3.
 */

interface Tab {
  id?: number;
  url?: string;
}

interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

interface RegisteredContentScript {
  id: string;
  matches?: string[];
  js?: string[];
  runAt?: 'document_start' | 'document_end' | 'document_idle';
  allFrames?: boolean;
  persistAcrossSessions?: boolean;
}

interface MessageSender {
  tab?: Tab;
}

interface Event<T extends (...args: never[]) => unknown> {
  addListener(callback: T): void;
}

export interface WebExtensionApi {
  runtime: {
    onInstalled: Event<() => void>;
    onStartup: Event<() => void>;
    onMessage: Event<
      (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => boolean | void
    >;
    sendMessage(message: unknown): Promise<unknown>;
  };
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    onChanged: Event<(changes: Record<string, StorageChange>, area: string) => void>;
  };
  permissions: {
    request(p: { origins: string[] }): Promise<boolean>;
    remove(p: { origins: string[] }): Promise<boolean>;
    contains(p: { origins: string[] }): Promise<boolean>;
    onAdded: Event<() => void>;
    onRemoved: Event<() => void>;
  };
  scripting: {
    registerContentScripts(scripts: RegisteredContentScript[]): Promise<void>;
    unregisterContentScripts(filter?: { ids: string[] }): Promise<void>;
    getRegisteredContentScripts(filter?: { ids: string[] }): Promise<RegisteredContentScript[]>;
    executeScript(injection: { target: { tabId: number }; files: string[] }): Promise<unknown>;
  };
  tabs: {
    query(q: { active: boolean; currentWindow: boolean }): Promise<Tab[]>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    reload(tabId: number): Promise<void>;
    onUpdated: Event<(tabId: number, change: { status?: string }) => void>;
  };
  action: {
    setIcon(d: { tabId?: number; path: Record<string, string> }): Promise<void>;
  };
}

declare const browser: WebExtensionApi | undefined;
declare const chrome: WebExtensionApi | undefined;

export const ext: WebExtensionApi =
  typeof browser !== 'undefined' && browser ? browser : (chrome as WebExtensionApi);

/** Messages between the popup, the background worker and the content script. */
export type Message =
  | { type: 'status' }
  | { type: 'active'; count: number }
  | { type: 'inactive' };

/** The content script's answer to a status message. */
export interface StatusReply {
  active: boolean;
  count: number;
}
