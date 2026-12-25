import { ext } from '../shared/browser-api';
import type { CropRect, PageProbeResult } from '../shared/types';

declare global {
  interface Window {
    __defectStudioRegionPickerCleanup?: () => void;
  }
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const classes =
    typeof el.className === 'string'
      ? el.className
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((c) => `.${c}`)
          .join('')
      : '';
  return `${tag}${id}${classes}`;
}

function getProbe(): PageProbeResult {
  return {
    url: window.location.href,
    title: document.title || '',
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    availWidth: window.screen?.availWidth ?? window.outerWidth,
    availHeight: window.screen?.availHeight ?? window.outerHeight,
    userAgent: navigator.userAgent
  };
}

function raf2(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function mountRegionPicker(): void {
  if (window.__defectStudioRegionPickerCleanup) {
    window.__defectStudioRegionPickerCleanup();
  }

  const host = document.createElement('div');
  host.setAttribute('data-defect-studio-picker', '1');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;cursor:crosshair;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.22);
        cursor: crosshair;
        user-select: none;
        -webkit-user-select: none;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      }
      .highlight {
        position: fixed;
        pointer-events: none;
        border: 2px solid #f43f5e;
        background: rgba(244, 63, 94, 0.12);
        box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.28);
        border-radius: 3px;
        box-sizing: border-box;
      }
      .badge {
        position: fixed;
        pointer-events: none;
        background: #0f172a;
        color: #f8fafc;
        font-size: 11px;
        font-weight: 600;
        padding: 4px 8px;
        border-radius: 6px;
        border: 1px solid rgba(255,255,255,0.16);
        box-shadow: 0 4px 12px rgba(0,0,0,0.35);
        white-space: nowrap;
        max-width: 360px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .hint {
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(15, 23, 42, 0.92);
        color: #f8fafc;
        font-size: 12px;
        font-weight: 500;
        padding: 7px 14px;
        border-radius: 999px;
        display: flex;
        align-items: center;
        gap: 10px;
        box-shadow: 0 6px 20px rgba(0,0,0,0.35);
        border: 1px solid rgba(255,255,255,0.15);
      }
      .cancel {
        background: rgba(255,255,255,0.16);
        color: #fff;
        border: none;
        border-radius: 999px;
        padding: 3px 9px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .cancel:hover { background: rgba(255,255,255,0.28); }
    </style>
    <div class="backdrop">
      <div class="highlight" hidden></div>
      <div class="badge" hidden></div>
      <div class="hint">
        <span>Click an element or drag to crop region · Esc to cancel</span>
        <button type="button" class="cancel">Cancel</button>
      </div>
    </div>
  `;

  const backdrop = shadow.querySelector<HTMLDivElement>('.backdrop')!;
  const highlight = shadow.querySelector<HTMLDivElement>('.highlight')!;
  const badge = shadow.querySelector<HTMLDivElement>('.badge')!;
  const cancelBtn = shadow.querySelector<HTMLButtonElement>('.cancel')!;

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let hoveredRect: CropRect | null = null;
  let hoveredLabel = '';
  let done = false;

  const showRect = (rect: CropRect, label: string) => {
    highlight.hidden = false;
    highlight.style.left = `${rect.x}px`;
    highlight.style.top = `${rect.y}px`;
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;

    badge.hidden = false;
    badge.textContent = label;
    const badgeTop = rect.y > 32 ? rect.y - 28 : rect.y + rect.height + 6;
    badge.style.left = `${Math.max(8, Math.min(rect.x, window.innerWidth - 260))}px`;
    badge.style.top = `${Math.max(8, Math.min(badgeTop, window.innerHeight - 32))}px`;
  };

  const cleanup = () => {
    if (done) return;
    done = true;
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    host.remove();
    delete window.__defectStudioRegionPickerCleanup;
  };

  const cancel = () => {
    cleanup();
    void ext.runtime.sendMessage({ type: 'REGION_CANCELLED' }).catch(() => {});
  };

  const finish = async (rect: CropRect) => {
    const clamped: CropRect = {
      x: Math.max(0, Math.round(rect.x)),
      y: Math.max(0, Math.round(rect.y)),
      width: Math.max(1, Math.min(Math.round(rect.width), window.innerWidth - Math.max(0, Math.round(rect.x)))),
      height: Math.max(1, Math.min(Math.round(rect.height), window.innerHeight - Math.max(0, Math.round(rect.y))))
    };
    const meta = getProbe();
    cleanup();
    await raf2();
    void ext.runtime
      .sendMessage({
        type: 'REGION_PICKED',
        rect: clamped,
        dpr: meta.devicePixelRatio,
        meta
      })
      .catch(() => {});
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };

  const onMouseMove = (e: MouseEvent) => {
    if (dragging) {
      const x = Math.min(startX, e.clientX);
      const y = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      showRect({ x, y, width: w, height: h }, `${Math.round(w)} × ${Math.round(h)}`);
      return;
    }

    // Temporarily disable pointer-events on host to inspect element underneath.
    host.style.pointerEvents = 'none';
    const el = document.elementFromPoint(e.clientX, e.clientY);
    host.style.pointerEvents = 'auto';

    if (el && el !== host && el !== document.documentElement) {
      const r = el.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) {
        hoveredRect = { x: r.left, y: r.top, width: r.width, height: r.height };
        hoveredLabel = `${describeElement(el)} · ${Math.round(r.width)} × ${Math.round(r.height)}`;
        showRect(hoveredRect, hoveredLabel);
      }
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.composedPath()[0];
    if (target === cancelBtn) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    backdrop.style.background = 'transparent';
  };

  const onMouseUp = (e: MouseEvent) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = false;

    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);
    if (w >= 6 && h >= 6) {
      void finish({
        x: Math.min(startX, e.clientX),
        y: Math.min(startY, e.clientY),
        width: w,
        height: h
      });
    } else if (hoveredRect) {
      void finish(hoveredRect);
    } else {
      cancel();
    }
  };

  cancelBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  });

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mouseup', onMouseUp, true);

  document.documentElement.appendChild(host);
  window.__defectStudioRegionPickerCleanup = cleanup;
}

mountRegionPicker();
