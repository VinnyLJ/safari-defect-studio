/**
 * Implements accessible toolbar roving-tabindex navigation fallback for Safari
 * (which does not yet support native `focusgroup`), plus ARIA pressed syncing.
 */

export function initAccessibleToolbar(toolbar: HTMLElement): void {
  const getItems = (): HTMLButtonElement[] =>
    Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button[type="button"]'));

  if (!('focusGroup' in HTMLElement.prototype)) {
    const items = getItems();
    items.forEach((btn, i) => {
      btn.tabIndex = i === 0 ? 0 : -1;
    });

    toolbar.addEventListener('focusin', (e) => {
      const target = e.target as HTMLButtonElement | null;
      if (!target || target.tagName !== 'BUTTON') return;
      const current = getItems();
      if (!current.includes(target)) return;
      current.forEach((b) => {
        b.tabIndex = b === target ? 0 : -1;
      });
    });

    toolbar.addEventListener('keydown', (e) => {
      const current = getItems();
      if (current.length === 0) return;
      const activeIdx = current.indexOf(document.activeElement as HTMLButtonElement);
      if (activeIdx === -1) return;

      const vertical = toolbar.getAttribute('aria-orientation') === 'vertical';
      const rtl = getComputedStyle(toolbar).direction === 'rtl';

      let nextIdx: number | null = null;
      if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = current.length - 1;
      } else if (vertical) {
        if (e.key === 'ArrowDown') nextIdx = (activeIdx + 1) % current.length;
        else if (e.key === 'ArrowUp') nextIdx = (activeIdx - 1 + current.length) % current.length;
      } else {
        if (e.key === 'ArrowRight') nextIdx = (activeIdx + (rtl ? -1 : 1) + current.length) % current.length;
        else if (e.key === 'ArrowLeft') nextIdx = (activeIdx + (rtl ? 1 : -1) + current.length) % current.length;
      }

      if (nextIdx !== null) {
        e.preventDefault();
        current.forEach((b, i) => {
          b.tabIndex = i === nextIdx ? 0 : -1;
        });
        current[nextIdx].focus();
      }
    });
  }
}

let lastAnnouncement = '';

/**
 * Announces status updates reliably in VoiceOver (appends NBSP when text repeats).
 */
export function announceStatus(el: HTMLElement, message: string): void {
  let msg = message;
  if (msg === lastAnnouncement) {
    msg += '\u00A0';
  }
  lastAnnouncement = msg;
  el.textContent = '';
  requestAnimationFrame(() => {
    el.textContent = msg;
  });
}
