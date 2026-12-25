/**
 * Unified cross-browser WebExtension API wrapper.
 * Prefers Safari's Promise-based `browser.*` API and falls back to `chrome.*`.
 */

type AnyRecord = Record<string, unknown>;

function getRawApi(): typeof chrome {
  const g = globalThis as unknown as { browser?: typeof chrome; chrome?: typeof chrome };
  if (g.browser) return g.browser;
  if (g.chrome) return g.chrome;
  throw new Error('WebExtension API (browser/chrome) is not available in this context.');
}

function isPromiseLike<T>(val: unknown): val is Promise<T> {
  return Boolean(val) && typeof (val as Promise<T>).then === 'function';
}

function callAsync<T>(
  namespace: unknown,
  method: string,
  ...args: unknown[]
): Promise<T> {
  const ns = namespace as AnyRecord;
  const fn = ns?.[method] as ((...a: unknown[]) => unknown) | undefined;
  if (typeof fn !== 'function') {
    return Promise.reject(new Error(`Extension API method ${method} is unavailable.`));
  }
  return new Promise<T>((resolve, reject) => {
    try {
      const api = getRawApi();
      const maybePromise = fn.call(ns, ...args, (result: T) => {
        const lastErr = api.runtime?.lastError;
        if (lastErr) {
          reject(new Error(lastErr.message ?? 'Extension API error'));
        } else {
          resolve(result);
        }
      });
      if (isPromiseLike<T>(maybePromise)) {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      // Safari's browser.* throws if a trailing callback argument is passed in strict signatures.
      try {
        const result = fn.apply(ns, args);
        if (isPromiseLike<T>(result)) {
          result.then(resolve, reject);
        } else {
          resolve(result as T);
        }
      } catch (err2) {
        reject(err2 instanceof Error ? err2 : err);
      }
    }
  });
}

export const ext = {
  raw(): typeof chrome {
    return getRawApi();
  },

  runtime: {
    getURL(path: string): string {
      return getRawApi().runtime.getURL(path);
    },
    sendMessage<T = unknown>(message: unknown): Promise<T> {
      const api = getRawApi();
      return callAsync<T>(api.runtime, 'sendMessage', message);
    },
    sendNativeMessage<T = unknown>(application: string, message: unknown): Promise<T> {
      const api = getRawApi();
      return callAsync<T>(api.runtime, 'sendNativeMessage', application, message);
    },
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: chrome.runtime.MessageSender,
          sendResponse: (response?: unknown) => void
        ) => boolean | void | Promise<unknown>
      ): void {
        getRawApi().runtime.onMessage.addListener(listener);
      },
      removeListener(
        listener: (
          message: unknown,
          sender: chrome.runtime.MessageSender,
          sendResponse: (response?: unknown) => void
        ) => boolean | void | Promise<unknown>
      ): void {
        getRawApi().runtime.onMessage.removeListener(listener);
      }
    }
  },

  tabs: {
    query(queryInfo: chrome.tabs.QueryInfo): Promise<chrome.tabs.Tab[]> {
      return callAsync<chrome.tabs.Tab[]>(getRawApi().tabs, 'query', queryInfo);
    },
    get(tabId: number): Promise<chrome.tabs.Tab> {
      return callAsync<chrome.tabs.Tab>(getRawApi().tabs, 'get', tabId);
    },
    create(createProperties: chrome.tabs.CreateProperties): Promise<chrome.tabs.Tab> {
      return callAsync<chrome.tabs.Tab>(getRawApi().tabs, 'create', createProperties);
    },
    update(tabId: number, updateProperties: chrome.tabs.UpdateProperties): Promise<chrome.tabs.Tab> {
      return callAsync<chrome.tabs.Tab>(getRawApi().tabs, 'update', tabId, updateProperties);
    },
    captureVisibleTab(
      windowId: number | undefined,
      options: chrome.tabs.CaptureVisibleTabOptions = { format: 'png' }
    ): Promise<string> {
      const api = getRawApi();
      if (typeof windowId === 'number') {
        return callAsync<string>(api.tabs, 'captureVisibleTab', windowId, options);
      }
      return callAsync<string>(api.tabs, 'captureVisibleTab', options);
    },
    sendMessage<T = unknown>(tabId: number, message: unknown): Promise<T> {
      return callAsync<T>(getRawApi().tabs, 'sendMessage', tabId, message);
    },
    onUpdated: {
      addListener(
        listener: (tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => void
      ): void {
        getRawApi().tabs.onUpdated.addListener(listener);
      },
      removeListener(
        listener: (tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => void
      ): void {
        getRawApi().tabs.onUpdated.removeListener(listener);
      }
    }
  },

  windows: {
    create(createData: chrome.windows.CreateData): Promise<chrome.windows.Window> {
      return callAsync<chrome.windows.Window>(getRawApi().windows, 'create', createData);
    },
    update(windowId: number, updateInfo: chrome.windows.UpdateInfo): Promise<chrome.windows.Window> {
      return callAsync<chrome.windows.Window>(getRawApi().windows, 'update', windowId, updateInfo);
    },
    remove(windowId: number): Promise<void> {
      return callAsync<void>(getRawApi().windows, 'remove', windowId);
    }
  },

  scripting: {
    executeScript<T = unknown>(
      injection: chrome.scripting.ScriptInjection<unknown[], T>
    ): Promise<chrome.scripting.InjectionResult<T>[]> {
      return callAsync<chrome.scripting.InjectionResult<T>[]>(
        getRawApi().scripting,
        'executeScript',
        injection
      );
    }
  },

  storage: {
    local: {
      get<T = Record<string, unknown>>(keys: string | string[] | Record<string, unknown> | null): Promise<T> {
        return callAsync<T>(getRawApi().storage.local, 'get', keys);
      },
      set(items: Record<string, unknown>): Promise<void> {
        return callAsync<void>(getRawApi().storage.local, 'set', items);
      }
    }
  },

  action: {
    setBadgeText(details: chrome.action.BadgeTextDetails): Promise<void> {
      const api = getRawApi();
      if (!api.action?.setBadgeText) return Promise.resolve();
      return callAsync<void>(api.action, 'setBadgeText', details);
    },
    setBadgeBackgroundColor(details: chrome.action.BadgeColorDetails): Promise<void> {
      const api = getRawApi();
      if (!api.action?.setBadgeBackgroundColor) return Promise.resolve();
      return callAsync<void>(api.action, 'setBadgeBackgroundColor', details);
    }
  },

  commands: {
    onCommand: {
      addListener(listener: (command: string, tab?: chrome.tabs.Tab) => void): void {
        const api = getRawApi();
        api.commands?.onCommand?.addListener(listener);
      }
    }
  }
};
