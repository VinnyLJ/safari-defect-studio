import {
  createId,
  type AnnotationItem,
  type CalloutAnnotation,
  type CaptureAsset,
  type CropRect,
  type Point,
  type StampConfig,
  type ToolType
} from '../shared/types';
import {
  clampCropRect,
  HistoryStack,
  hitTestAnnotation,
  normalizeRect,
  translateAnnotation
} from './canvas-geometry';
import { renderAssetToCanvas } from './canvas-renderer';

export interface CanvasEngineCallbacks {
  onAssetChanged: (asset: CaptureAsset) => void;
  onSelectionChanged: (item: AnnotationItem | null) => void;
  onHistoryChanged: (canUndo: boolean, canRedo: boolean) => void;
  onRequestTextInput: (title: string, initialValue: string, callback: (value: string | null) => void) => void;
}

export class CanvasEngine {
  private canvas: HTMLCanvasElement;
  private container: HTMLElement;
  private callbacks: CanvasEngineCallbacks;

  private asset: CaptureAsset | null = null;
  private image: HTMLImageElement | null = null;
  private globalStamp: StampConfig;

  private activeTool: ToolType = 'arrow';
  private activeColor = '#f43f5e';
  private activeStrokeWidth = 4;
  private selectedId: string | null = null;
  private zoom = 1;
  private fitMode = true;

  private history = new HistoryStack<AnnotationItem[]>(60);
  private dragging = false;
  private dragMode: 'create' | 'move' | 'crop' | null = null;
  private startPt: Point = { x: 0, y: 0 };
  private lastPt: Point = { x: 0, y: 0 };
  private draftItem: AnnotationItem | null = null;
  private cropDraft: CropRect | null = null;
  private moveSnapshotTaken = false;

  constructor(
    canvas: HTMLCanvasElement,
    container: HTMLElement,
    globalStamp: StampConfig,
    callbacks: CanvasEngineCallbacks
  ) {
    this.canvas = canvas;
    this.container = container;
    this.globalStamp = globalStamp;
    this.callbacks = callbacks;

    this.bindEvents();
  }

  public setGlobalStamp(stamp: StampConfig): void {
    this.globalStamp = stamp;
    this.render();
  }

  public loadAsset(asset: CaptureAsset | null, image: HTMLImageElement | null): void {
    this.asset = asset;
    this.image = image;
    this.selectedId = null;
    this.draftItem = null;
    this.cropDraft = null;
    this.history.clear();
    this.fitMode = true;
    this.callbacks.onSelectionChanged(null);
    this.emitHistory();
    this.render();
    this.applyZoomCss();
  }

  public refreshAsset(asset: CaptureAsset): void {
    this.asset = asset;
    this.render();
    this.applyZoomCss();
  }

  public setTool(tool: ToolType): void {
    this.activeTool = tool;
    if (tool !== 'select') {
      this.selectedId = null;
      this.callbacks.onSelectionChanged(null);
    }
    this.canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair';
    this.render();
  }

  public setColor(color: string): void {
    this.activeColor = color;
    if (this.asset && this.selectedId) {
      const idx = this.asset.annotations.findIndex((a) => a.id === this.selectedId);
      if (idx !== -1 && this.asset.annotations[idx].type !== 'blur') {
        this.history.push(this.asset.annotations);
        const updated = { ...this.asset.annotations[idx], color } as AnnotationItem;
        const next = [...this.asset.annotations];
        next[idx] = updated;
        this.asset = { ...this.asset, annotations: next };
        this.callbacks.onAssetChanged(this.asset);
        this.callbacks.onSelectionChanged(updated);
        this.emitHistory();
        this.render();
      }
    }
  }

  public setStrokeWidth(width: number): void {
    this.activeStrokeWidth = width;
  }

  public getZoom(): number {
    return this.zoom;
  }

  public setZoom(nextZoom: number): void {
    this.fitMode = false;
    this.zoom = Math.max(0.15, Math.min(4, nextZoom));
    this.applyZoomCss();
  }

  public fitToContainer(): void {
    this.fitMode = true;
    this.applyZoomCss();
  }

  public undo(): void {
    if (!this.asset) return;
    const prev = this.history.undo(this.asset.annotations);
    if (!prev) return;
    this.asset = { ...this.asset, annotations: prev };
    this.selectedId = null;
    this.callbacks.onSelectionChanged(null);
    this.callbacks.onAssetChanged(this.asset);
    this.emitHistory();
    this.render();
  }

  public redo(): void {
    if (!this.asset) return;
    const next = this.history.redo(this.asset.annotations);
    if (!next) return;
    this.asset = { ...this.asset, annotations: next };
    this.selectedId = null;
    this.callbacks.onSelectionChanged(null);
    this.callbacks.onAssetChanged(this.asset);
    this.emitHistory();
    this.render();
  }

  public deleteSelected(): void {
    if (!this.asset || !this.selectedId) return;
    this.history.push(this.asset.annotations);
    this.asset = {
      ...this.asset,
      annotations: this.asset.annotations.filter((a) => a.id !== this.selectedId)
    };
    this.selectedId = null;
    this.callbacks.onSelectionChanged(null);
    this.callbacks.onAssetChanged(this.asset);
    this.emitHistory();
    this.render();
  }

  public clearAll(): void {
    if (!this.asset) return;
    if (this.asset.annotations.length === 0 && !this.asset.crop) return;
    this.history.push(this.asset.annotations);
    this.asset = { ...this.asset, annotations: [], crop: undefined };
    this.selectedId = null;
    this.callbacks.onSelectionChanged(null);
    this.callbacks.onAssetChanged(this.asset);
    this.emitHistory();
    this.render();
    this.applyZoomCss();
  }

  public resetCrop(): void {
    if (!this.asset?.crop) return;
    this.asset = { ...this.asset, crop: undefined };
    this.callbacks.onAssetChanged(this.asset);
    this.render();
    this.applyZoomCss();
  }

  public updateCalloutNote(id: string, note: string): void {
    if (!this.asset) return;
    const idx = this.asset.annotations.findIndex((a) => a.id === id && a.type === 'callout');
    if (idx === -1) return;
    const next = [...this.asset.annotations];
    next[idx] = { ...(next[idx] as CalloutAnnotation), note };
    this.asset = { ...this.asset, annotations: next };
    this.callbacks.onAssetChanged(this.asset);
  }

  private emitHistory(): void {
    this.callbacks.onHistoryChanged(this.history.canUndo(), this.history.canRedo());
  }

  private getNextCalloutNumber(): number {
    if (!this.asset) return 1;
    const nums = this.asset.annotations
      .filter((a): a is CalloutAnnotation => a.type === 'callout')
      .map((c) => c.number);
    return nums.length === 0 ? 1 : Math.max(...nums) + 1;
  }

  private toCanvasPoint(e: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / Math.max(1, rect.width);
    const scaleY = this.canvas.height / Math.max(1, rect.height);
    const rawX = (e.clientX - rect.left) * scaleX;
    const rawY = (e.clientY - rect.top) * scaleY;

    // Account for top outside-bar stamp offset if present.
    let offsetY = 0;
    if (this.asset && this.image) {
      const effectiveStamp = { ...this.globalStamp, ...(this.asset.stampOverride ?? {}) };
      if (effectiveStamp.enabled && effectiveStamp.placement === 'outside-bar' && effectiveStamp.corner.startsWith('top')) {
        const cropH = this.asset.crop?.height ?? this.image.naturalHeight;
        offsetY = Math.max(0, this.canvas.height - cropH);
      }
    }
    return { x: rawX, y: rawY - offsetY };
  }

  private applyZoomCss(): void {
    if (!this.asset || !this.image || this.canvas.width === 0) return;
    if (this.fitMode) {
      const cw = Math.max(200, this.container.clientWidth - 40);
      const ch = Math.max(200, this.container.clientHeight - 40);
      const fitScale = Math.min(1, cw / this.canvas.width, ch / this.canvas.height);
      this.zoom = fitScale;
    }
    this.canvas.style.width = `${Math.round(this.canvas.width * this.zoom)}px`;
    this.canvas.style.height = `${Math.round(this.canvas.height * this.zoom)}px`;
  }

  public render(): void {
    if (!this.asset || !this.image) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      return;
    }

    const combined: CaptureAsset = this.draftItem
      ? { ...this.asset, annotations: [...this.asset.annotations, this.draftItem] }
      : this.asset;

    renderAssetToCanvas(this.canvas, this.image, combined, this.globalStamp, {
      selectedId: this.selectedId,
      includeAnnotations: true,
      includeStamp: true
    });

    if (this.cropDraft) {
      const ctx = this.canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.clearRect(this.cropDraft.x, this.cropDraft.y, this.cropDraft.width, this.cropDraft.height);
        ctx.drawImage(
          this.image,
          this.cropDraft.x,
          this.cropDraft.y,
          this.cropDraft.width,
          this.cropDraft.height,
          this.cropDraft.x,
          this.cropDraft.y,
          this.cropDraft.width,
          this.cropDraft.height
        );
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(this.cropDraft.x, this.cropDraft.y, this.cropDraft.width, this.cropDraft.height);
        ctx.restore();
      }
    }
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.asset || !this.image || e.button !== 0) return;
      const pt = this.toCanvasPoint(e);
      this.startPt = pt;
      this.lastPt = pt;
      this.dragging = true;
      this.moveSnapshotTaken = false;
      this.canvas.setPointerCapture(e.pointerId);

      const dpr = Math.max(1, this.asset.metadata.dpr || 1);

      if (this.activeTool === 'select') {
        const hit = [...this.asset.annotations].reverse().find((a) => hitTestAnnotation(a, pt, 10 * dpr));
        this.selectedId = hit?.id ?? null;
        this.callbacks.onSelectionChanged(hit ?? null);
        this.dragMode = hit ? 'move' : null;
        this.render();
        return;
      }

      if (this.activeTool === 'crop') {
        this.dragMode = 'crop';
        this.cropDraft = { x: pt.x, y: pt.y, width: 1, height: 1 };
        this.render();
        return;
      }

      if (this.activeTool === 'callout') {
        this.dragging = false;
        const num = this.getNextCalloutNumber();
        const item: CalloutAnnotation = {
          id: createId('ann'),
          type: 'callout',
          x: pt.x,
          y: pt.y,
          number: num,
          note: '',
          color: this.activeColor,
          size: Math.round(16 * dpr)
        };
        this.history.push(this.asset.annotations);
        this.asset = { ...this.asset, annotations: [...this.asset.annotations, item] };
        this.selectedId = item.id;
        this.callbacks.onAssetChanged(this.asset);
        this.callbacks.onSelectionChanged(item);
        this.emitHistory();
        this.render();
        this.callbacks.onRequestTextInput(`Callout #${num} note`, '', (val) => {
          if (val !== null) this.updateCalloutNote(item.id, val);
        });
        return;
      }

      if (this.activeTool === 'text') {
        this.dragging = false;
        this.callbacks.onRequestTextInput('Label text', '', (val) => {
          if (!val?.trim() || !this.asset) return;
          const item: AnnotationItem = {
            id: createId('ann'),
            type: 'text',
            x: pt.x,
            y: pt.y,
            text: val.trim(),
            color: this.activeColor,
            fontSize: Math.round(16 * dpr)
          };
          this.history.push(this.asset.annotations);
          this.asset = { ...this.asset, annotations: [...this.asset.annotations, item] };
          this.selectedId = item.id;
          this.callbacks.onAssetChanged(this.asset);
          this.callbacks.onSelectionChanged(item);
          this.emitHistory();
          this.render();
        });
        return;
      }

      this.dragMode = 'create';
      const sw = this.activeStrokeWidth * dpr;
      switch (this.activeTool) {
        case 'arrow':
          this.draftItem = {
            id: createId('ann'),
            type: 'arrow',
            x1: pt.x,
            y1: pt.y,
            x2: pt.x,
            y2: pt.y,
            color: this.activeColor,
            strokeWidth: sw
          };
          break;
        case 'rect':
          this.draftItem = {
            id: createId('ann'),
            type: 'rect',
            x: pt.x,
            y: pt.y,
            width: 0,
            height: 0,
            color: this.activeColor,
            strokeWidth: sw
          };
          break;
        case 'ellipse':
          this.draftItem = {
            id: createId('ann'),
            type: 'ellipse',
            x: pt.x,
            y: pt.y,
            width: 0,
            height: 0,
            color: this.activeColor,
            strokeWidth: sw
          };
          break;
        case 'blur':
          this.draftItem = {
            id: createId('ann'),
            type: 'blur',
            x: pt.x,
            y: pt.y,
            width: 0,
            height: 0,
            pixelSize: Math.round(14 * dpr)
          };
          break;
        case 'pen':
          this.draftItem = {
            id: createId('ann'),
            type: 'pen',
            points: [pt],
            color: this.activeColor,
            strokeWidth: sw
          };
          break;
        case 'highlighter':
          this.draftItem = {
            id: createId('ann'),
            type: 'highlighter',
            points: [pt],
            color: this.activeColor === '#f43f5e' ? '#facc15' : this.activeColor,
            strokeWidth: sw * 4.5
          };
          break;
      }
      this.render();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging || !this.asset || !this.image) return;
      const pt = this.toCanvasPoint(e);

      if (this.dragMode === 'move' && this.selectedId) {
        const dx = pt.x - this.lastPt.x;
        const dy = pt.y - this.lastPt.y;
        if (!this.moveSnapshotTaken && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
          this.history.push(this.asset.annotations);
          this.moveSnapshotTaken = true;
        }
        const next = this.asset.annotations.map((a) =>
          a.id === this.selectedId ? translateAnnotation(a, dx, dy) : a
        );
        this.asset = { ...this.asset, annotations: next };
        this.lastPt = pt;
        this.render();
        return;
      }

      if (this.dragMode === 'crop') {
        this.cropDraft = normalizeRect(this.startPt.x, this.startPt.y, pt.x, pt.y);
        this.render();
        return;
      }

      if (this.dragMode === 'create' && this.draftItem) {
        if (this.draftItem.type === 'arrow') {
          this.draftItem.x2 = pt.x;
          this.draftItem.y2 = pt.y;
        } else if (
          this.draftItem.type === 'rect' ||
          this.draftItem.type === 'ellipse' ||
          this.draftItem.type === 'blur'
        ) {
          const r = normalizeRect(this.startPt.x, this.startPt.y, pt.x, pt.y);
          this.draftItem.x = r.x;
          this.draftItem.y = r.y;
          this.draftItem.width = r.width;
          this.draftItem.height = r.height;
        } else if (this.draftItem.type === 'pen' || this.draftItem.type === 'highlighter') {
          this.draftItem.points.push(pt);
        }
        this.render();
      }
    });

    this.canvas.addEventListener('pointerup', () => {
      if (!this.dragging || !this.asset || !this.image) return;
      this.dragging = false;

      if (this.dragMode === 'move' && this.moveSnapshotTaken) {
        this.callbacks.onAssetChanged(this.asset);
        this.emitHistory();
      } else if (this.dragMode === 'crop' && this.cropDraft) {
        if (this.cropDraft.width >= 24 && this.cropDraft.height >= 24) {
          const baseOffsetX = this.asset.crop?.x ?? 0;
          const baseOffsetY = this.asset.crop?.y ?? 0;
          const nextCrop = clampCropRect(
            {
              x: baseOffsetX + this.cropDraft.x,
              y: baseOffsetY + this.cropDraft.y,
              width: this.cropDraft.width,
              height: this.cropDraft.height
            },
            this.image.naturalWidth,
            this.image.naturalHeight
          );
          this.asset = { ...this.asset, crop: nextCrop };
          this.callbacks.onAssetChanged(this.asset);
          this.fitMode = true;
        }
        this.cropDraft = null;
        this.render();
        this.applyZoomCss();
      } else if (this.dragMode === 'create' && this.draftItem) {
        const d = this.draftItem;
        const valid =
          d.type === 'arrow'
            ? Math.hypot(d.x2 - d.x1, d.y2 - d.y1) >= 8
            : d.type === 'pen' || d.type === 'highlighter'
              ? d.points.length >= 2
              : d.type === 'rect' || d.type === 'ellipse' || d.type === 'blur'
                ? d.width >= 6 && d.height >= 6
                : true;
        if (valid) {
          this.history.push(this.asset.annotations);
          this.asset = { ...this.asset, annotations: [...this.asset.annotations, d] };
          this.callbacks.onAssetChanged(this.asset);
          this.emitHistory();
        }
        this.draftItem = null;
        this.render();
      }
      this.dragMode = null;
    });

    window.addEventListener('resize', () => {
      if (this.fitMode) this.applyZoomCss();
    });
  }
}
