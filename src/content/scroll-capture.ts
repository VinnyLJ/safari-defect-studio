import { ext } from '../shared/browser-api';

declare global {
  interface Window {
    __defectStudioScrollCaptureInstalled?: boolean;
  }
}

interface SavedVisibility {
  el: HTMLElement;
  visibility: string;
  priority: string;
}

if (!window.__defectStudioScrollCaptureInstalled) {
  window.__defectStudioScrollCaptureInstalled = true;

  let origScrollX = 0;
  let origScrollY = 0;
  let origScrollBehavior = '';
  let hiddenEls: SavedVisibility[] = [];
  let fixedHidden = false;

  const waitFrames = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
    });

  const hideFixedAndSticky = () => {
    if (fixedHidden) return;
    fixedHidden = true;
    const all = document.querySelectorAll<HTMLElement>('*');
    for (const el of all) {
      const style = window.getComputedStyle(el);
      if (style.position === 'fixed' || style.position === 'sticky') {
        if (style.visibility !== 'hidden') {
          hiddenEls.push({
            el,
            visibility: el.style.getPropertyValue('visibility'),
            priority: el.style.getPropertyPriority('visibility')
          });
          el.style.setProperty('visibility', 'hidden', 'important');
        }
      }
    }
  };

  const restoreState = () => {
    for (const entry of hiddenEls) {
      if (entry.visibility) {
        entry.el.style.setProperty('visibility', entry.visibility, entry.priority);
      } else {
        entry.el.style.removeProperty('visibility');
      }
    }
    hiddenEls = [];
    fixedHidden = false;
    window.scrollTo({ left: origScrollX, top: origScrollY, behavior: 'instant' as ScrollBehavior });
    document.documentElement.style.scrollBehavior = origScrollBehavior;
  };

  ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const msg = message as { type?: string; y?: number; hideFixed?: boolean };
    if (!msg?.type) return;

    if (msg.type === 'SCROLL_PREPARE') {
      origScrollX = window.scrollX;
      origScrollY = window.scrollY;
      origScrollBehavior = document.documentElement.style.scrollBehavior;
      document.documentElement.style.scrollBehavior = 'auto';
      hiddenEls = [];
      fixedHidden = false;

      const totalHeight = Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight ?? 0,
        window.innerHeight
      );
      const totalWidth = Math.max(
        document.documentElement.scrollWidth,
        document.body?.scrollWidth ?? 0,
        window.innerWidth
      );

      sendResponse({
        totalWidth,
        totalHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        dpr: window.devicePixelRatio || 1
      });
      return true;
    }

    if (msg.type === 'SCROLL_STEP') {
      if (msg.hideFixed) {
        hideFixedAndSticky();
      }
      window.scrollTo({ left: 0, top: msg.y ?? 0, behavior: 'instant' as ScrollBehavior });
      void waitFrames().then(() => {
        sendResponse({ scrollY: window.scrollY, scrollX: window.scrollX });
      });
      return true;
    }

    if (msg.type === 'SCROLL_RESTORE') {
      restoreState();
      sendResponse({ restored: true });
      return true;
    }
  });
}
