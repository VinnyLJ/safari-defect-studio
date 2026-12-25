import { ext } from '../shared/browser-api';

declare global {
  interface Window {
    __defectStudioLiveAnnotator?: {
      stop: () => void;
      toggleMode: () => void;
    };
  }
}

type LiveTool = 'arrow' | 'rect' | 'pen' | 'pin';

interface LiveStroke {
  tool: LiveTool;
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  points?: Array<{ x: number; y: number }>;
  pinNumber?: number;
}

const COLORS = ['#f43f5e', '#f59e0b', '#3b82f6', '#10b981'];

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = 16;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function mountLiveAnnotator(): void {
  if (window.__defectStudioLiveAnnotator) {
    window.__defectStudioLiveAnnotator.stop();
  }

  const host = document.createElement('div');
  host.setAttribute('data-defect-studio-live', '1');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      canvas {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        touch-action: none;
      }
      canvas.draw-mode {
        pointer-events: auto;
        cursor: crosshair;
      }
      .ripple {
        position: fixed;
        width: 36px;
        height: 36px;
        margin: -18px 0 0 -18px;
        border-radius: 50%;
        border: 3px solid #f43f5e;
        background: rgba(244, 63, 94, 0.22);
        pointer-events: none;
        animation: ds-ripple 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes ds-ripple {
        0% { transform: scale(0.35); opacity: 1; }
        100% { transform: scale(1.75); opacity: 0; }
      }
      .pill {
        position: fixed;
        bottom: 20px;
        left: 20px;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 10px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.9);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        color: #f8fafc;
        border: 1px solid rgba(255,255,255,0.18);
        box-shadow: 0 10px 28px rgba(0,0,0,0.4);
        pointer-events: auto;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
        font-size: 12px;
        user-select: none;
      }
      .drag {
        cursor: grab;
        display: flex;
        align-items: center;
        gap: 6px;
        padding-right: 4px;
        border-right: 1px solid rgba(255,255,255,0.18);
      }
      .dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #f43f5e;
        box-shadow: 0 0 0 3px rgba(244, 63, 94, 0.3);
      }
      .timer {
        font-variant-numeric: tabular-nums;
        font-weight: 600;
        font-size: 11px;
        min-width: 34px;
      }
      button {
        border: 1px solid transparent;
        background: transparent;
        color: #e2e8f0;
        border-radius: 999px;
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      button:hover { background: rgba(255,255,255,0.14); }
      button[aria-pressed="true"] {
        background: #f43f5e;
        color: #fff;
      }
      .mode-btn[aria-pressed="false"] {
        background: rgba(255,255,255,0.12);
      }
      .swatch {
        width: 16px;
        height: 16px;
        padding: 0;
        border-radius: 50%;
        border: 2px solid #fff;
      }
      .tools { display: flex; align-items: center; gap: 3px; }
      .tools[hidden] { display: none; }
    </style>
    <canvas></canvas>
    <div class="pill" role="toolbar" aria-label="Live recording annotation controls">
      <div class="drag" title="Drag to move">
        <span class="dot" aria-hidden="true"></span>
        <span class="timer">00:00</span>
      </div>
      <button type="button" class="mode-btn" aria-pressed="false" title="Toggle Interact / Draw (Alt+D)">Interact</button>
      <div class="tools" hidden>
        <button type="button" data-tool="arrow" aria-pressed="true" title="Arrow">↗</button>
        <button type="button" data-tool="rect" aria-pressed="false" title="Box">□</button>
        <button type="button" data-tool="pen" aria-pressed="false" title="Pen">✎</button>
        <button type="button" data-tool="pin" aria-pressed="false" title="Numbered pin">#</button>
        <button type="button" class="swatch" title="Cycle color"></button>
        <button type="button" class="undo" title="Undo (Alt+Z)">↶</button>
        <button type="button" class="clear" title="Clear (Alt+C)">✕</button>
      </div>
      <button type="button" class="collapse" title="Minimize">−</button>
    </div>
  `;

  const canvas = shadow.querySelector<HTMLCanvasElement>('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const pill = shadow.querySelector<HTMLDivElement>('.pill')!;
  const dragHandle = shadow.querySelector<HTMLDivElement>('.drag')!;
  const timerEl = shadow.querySelector<HTMLSpanElement>('.timer')!;
  const modeBtn = shadow.querySelector<HTMLButtonElement>('.mode-btn')!;
  const toolsWrap = shadow.querySelector<HTMLDivElement>('.tools')!;
  const swatchBtn = shadow.querySelector<HTMLButtonElement>('.swatch')!;
  const undoBtn = shadow.querySelector<HTMLButtonElement>('.undo')!;
  const clearBtn = shadow.querySelector<HTMLButtonElement>('.clear')!;
  const collapseBtn = shadow.querySelector<HTMLButtonElement>('.collapse')!;

  let drawMode = false;
  let collapsed = false;
  let activeTool: LiveTool = 'arrow';
  let colorIdx = 0;
  let pinCounter = 1;
  const strokes: LiveStroke[] = [];
  let current: LiveStroke | null = null;

  swatchBtn.style.background = COLORS[colorIdx];

  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    render();
  };

  const renderStroke = (s: LiveStroke) => {
    if (s.tool === 'arrow') {
      drawArrow(ctx, s.x1, s.y1, s.x2, s.y2, s.color);
    } else if (s.tool === 'rect') {
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3.5;
      ctx.strokeRect(
        Math.min(s.x1, s.x2),
        Math.min(s.y1, s.y2),
        Math.abs(s.x2 - s.x1),
        Math.abs(s.y2 - s.y1)
      );
      ctx.restore();
    } else if (s.tool === 'pen' && s.points && s.points.length > 1) {
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x, s.points[i].y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (s.tool === 'pin') {
      ctx.save();
      ctx.beginPath();
      ctx.arc(s.x1, s.y1, 14, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.pinNumber ?? 1), s.x1, s.y1 + 0.5);
      ctx.restore();
    }
  };

  const render = () => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const s of strokes) renderStroke(s);
    if (current) renderStroke(current);
  };

  const setDrawMode = (next: boolean) => {
    drawMode = next;
    canvas.classList.toggle('draw-mode', drawMode);
    modeBtn.setAttribute('aria-pressed', String(drawMode));
    modeBtn.textContent = drawMode ? 'Drawing' : 'Interact';
    toolsWrap.hidden = collapsed || !drawMode;
  };

  const startedAt = Date.now();
  const timerHandle = window.setInterval(() => {
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    timerEl.textContent = `${mm}:${ss}`;
  }, 1000);

  // Click ripple in BOTH interact & draw mode
  const onGlobalPointerDown = (e: PointerEvent) => {
    if (e.composedPath().includes(pill)) return;
    const ripple = document.createElement('div');
    ripple.className = 'ripple';
    ripple.style.left = `${e.clientX}px`;
    ripple.style.top = `${e.clientY}px`;
    shadow.appendChild(ripple);
    window.setTimeout(() => ripple.remove(), 560);
  };

  // Canvas drawing handlers
  const onCanvasDown = (e: PointerEvent) => {
    if (!drawMode || e.button !== 0) return;
    e.preventDefault();
    const color = COLORS[colorIdx];
    if (activeTool === 'pin') {
      strokes.push({
        tool: 'pin',
        color,
        x1: e.clientX,
        y1: e.clientY,
        x2: e.clientX,
        y2: e.clientY,
        pinNumber: pinCounter++
      });
      render();
      return;
    }
    current = {
      tool: activeTool,
      color,
      x1: e.clientX,
      y1: e.clientY,
      x2: e.clientX,
      y2: e.clientY,
      points: activeTool === 'pen' ? [{ x: e.clientX, y: e.clientY }] : undefined
    };
    canvas.setPointerCapture(e.pointerId);
  };

  const onCanvasMove = (e: PointerEvent) => {
    if (!current) return;
    current.x2 = e.clientX;
    current.y2 = e.clientY;
    if (current.tool === 'pen' && current.points) {
      current.points.push({ x: e.clientX, y: e.clientY });
    }
    render();
  };

  const onCanvasUp = () => {
    if (!current) return;
    strokes.push(current);
    current = null;
    render();
  };

  // Draggable pill
  let draggingPill = false;
  let pillOffsetX = 0;
  let pillOffsetY = 0;
  dragHandle.addEventListener('pointerdown', (e) => {
    draggingPill = true;
    const r = pill.getBoundingClientRect();
    pillOffsetX = e.clientX - r.left;
    pillOffsetY = e.clientY - r.top;
    dragHandle.setPointerCapture(e.pointerId);
  });
  dragHandle.addEventListener('pointermove', (e) => {
    if (!draggingPill) return;
    pill.style.left = `${Math.max(8, Math.min(window.innerWidth - 180, e.clientX - pillOffsetX))}px`;
    pill.style.top = `${Math.max(8, Math.min(window.innerHeight - 50, e.clientY - pillOffsetY))}px`;
    pill.style.bottom = 'auto';
  });
  dragHandle.addEventListener('pointerup', () => {
    draggingPill = false;
  });

  modeBtn.addEventListener('click', () => setDrawMode(!drawMode));
  swatchBtn.addEventListener('click', () => {
    colorIdx = (colorIdx + 1) % COLORS.length;
    swatchBtn.style.background = COLORS[colorIdx];
  });
  undoBtn.addEventListener('click', () => {
    const popped = strokes.pop();
    if (popped?.tool === 'pin' && pinCounter > 1) pinCounter--;
    render();
  });
  clearBtn.addEventListener('click', () => {
    strokes.length = 0;
    pinCounter = 1;
    render();
  });
  collapseBtn.addEventListener('click', () => {
    collapsed = !collapsed;
    toolsWrap.hidden = collapsed || !drawMode;
    modeBtn.hidden = collapsed;
    collapseBtn.textContent = collapsed ? '+' : '−';
  });

  shadow.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTool = (btn.dataset.tool as LiveTool) || 'arrow';
      shadow.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
    });
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'd') {
      e.preventDefault();
      setDrawMode(!drawMode);
    } else if (key === 'z') {
      e.preventDefault();
      strokes.pop();
      render();
    } else if (key === 'c') {
      e.preventDefault();
      strokes.length = 0;
      pinCounter = 1;
      render();
    }
  };

  const onRuntimeMessage = (message: unknown) => {
    const msg = message as { type?: string };
    if (msg?.type === 'LIVE_ANNOTATOR_STOP') {
      stop();
    } else if (msg?.type === 'LIVE_ANNOTATOR_TOGGLE_MODE') {
      setDrawMode(!drawMode);
    }
  };

  const stop = () => {
    window.clearInterval(timerHandle);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointerdown', onGlobalPointerDown, true);
    window.removeEventListener('keydown', onKeyDown, true);
    ext.runtime.onMessage.removeListener(onRuntimeMessage);
    host.remove();
    delete window.__defectStudioLiveAnnotator;
  };

  canvas.addEventListener('pointerdown', onCanvasDown);
  canvas.addEventListener('pointermove', onCanvasMove);
  canvas.addEventListener('pointerup', onCanvasUp);
  window.addEventListener('resize', resize);
  window.addEventListener('pointerdown', onGlobalPointerDown, true);
  window.addEventListener('keydown', onKeyDown, true);
  ext.runtime.onMessage.addListener(onRuntimeMessage);

  document.documentElement.appendChild(host);
  resize();

  window.__defectStudioLiveAnnotator = {
    stop,
    toggleMode: () => setDrawMode(!drawMode)
  };
}

mountLiveAnnotator();
