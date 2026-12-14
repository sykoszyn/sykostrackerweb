/**
 * Cross-browser & Web compatibility layer.
 *
 * Supports:
 *  - Chromium MV3 (chrome.*)
 *  - Firefox MV3 (browser.*)
 *  - Standalone Web App (Vercel / PWA) via localStorage + custom events
 */

type Api = typeof chrome;

const g = globalThis as unknown as { browser?: Api; chrome?: Api };

export const ext: Api = (g.browser ?? g.chrome) as Api;

export const isWeb: boolean = !ext?.runtime?.id;

export const isFirefox: boolean =
  !isWeb && typeof g.browser !== 'undefined' && typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

export function hasSessionStorage(): boolean {
  return !!ext?.storage?.session;
}

/**
 * In extension mode, false once the extension was reloaded/updated/removed
 * while a content script is still alive ("Extension context invalidated").
 * In web mode, always true.
 */
export function contextValid(): boolean {
  if (isWeb) return true;
  try {
    return !!ext?.runtime?.id;
  } catch {
    return false;
  }
}

export function isContextInvalidated(e: unknown): boolean {
  return /extension context invalidated/i.test(String((e as Error)?.message ?? e));
}

const WEB_EVENT = 'sykos:storage';

export async function storageGet<T>(key: string, fallback: T): Promise<T> {
  if (isWeb) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      return raw !== null && raw !== undefined ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  }
  if (!contextValid()) return fallback;
  try {
    const out = await ext.storage.local.get(key);
    return (out?.[key] as T | undefined) ?? fallback;
  } catch (e) {
    if (isContextInvalidated(e)) return fallback;
    throw e;
  }
}

export async function storageSet(key: string, value: unknown): Promise<void> {
  if (isWeb) {
    try {
      globalThis.localStorage?.setItem(key, JSON.stringify(value));
      globalThis.dispatchEvent?.(new CustomEvent(WEB_EVENT, { detail: { key, value } }));
    } catch {
      /* quota exceeded or private mode */
    }
    return;
  }
  if (!contextValid()) return;
  try {
    await ext.storage.local.set({ [key]: value });
  } catch (e) {
    if (!isContextInvalidated(e)) throw e;
  }
}

export function onStorageChange(key: string, cb: (value: unknown) => void): () => void {
  if (isWeb) {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string; value: unknown }>).detail;
      if (detail?.key === key) cb(detail.value);
    };
    const onNative = (e: StorageEvent) => {
      if (e.key === key) {
        try {
          cb(e.newValue ? JSON.parse(e.newValue) : undefined);
        } catch {
          cb(undefined);
        }
      }
    };
    globalThis.addEventListener?.(WEB_EVENT, onCustom);
    globalThis.addEventListener?.('storage', onNative);
    return () => {
      globalThis.removeEventListener?.(WEB_EVENT, onCustom);
      globalThis.removeEventListener?.('storage', onNative);
    };
  }
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && key in changes) cb(changes[key].newValue);
  };
  try {
    ext.storage.onChanged.addListener(listener);
  } catch {
    return () => undefined;
  }
  return () => {
    try {
      ext.storage.onChanged.removeListener(listener);
    } catch {
      /* context already gone */
    }
  };
}

export function getURL(path: string): string {
  if (isWeb) return path.startsWith('/') ? path : `/${path}`;
  return ext.runtime.getURL(path);
}

export async function openTab(url: string): Promise<void> {
  if (isWeb) {
    globalThis.open?.(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await ext.tabs.create({ url });
}

export interface NotifyOptions {
  title: string;
  message: string;
  requireInteraction?: boolean;
}

export async function notify(id: string, o: NotifyOptions): Promise<void> {
  if (isWeb || !ext?.notifications) return;
  const base: chrome.notifications.NotificationCreateOptions = {
    type: 'basic',
    iconUrl: getURL('icons/icon-128.png'),
    title: o.title,
    message: o.message,
  };
  if (!isFirefox && o.requireInteraction) base.requireInteraction = true;
  try {
    await ext.notifications.create(id, base);
  } catch {
    /* notifications may be disabled at OS level — not fatal */
  }
}

/**
 * Registers an async message handler in a way that works on both engines.
 * Return `undefined` from `handler` to let other listeners respond.
 */
export function onMessage(handler: (msg: any, sender: chrome.runtime.MessageSender) => Promise<unknown> | undefined) {
  if (isWeb || !ext?.runtime?.onMessage) return;
  ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const p = handler(msg, sender);
    if (!p) return false;
    p.then(sendResponse, (e) => sendResponse({ ok: false, error: { code: 'INTERNAL', message: String(e?.message ?? e) } }));
    return true;
  });
}
