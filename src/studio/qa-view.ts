import {
  deleteQaGuide,
  getBlob,
  getSessionQaGuides,
  getSessionSitemaps,
  saveQaGuide
} from '../shared/db';
import { buildCaptureFilename } from '../shared/filename';
import {
  buildGuideFromSitemapNodes,
  computeQaSummary,
  parseQaImport,
  statusDisplayLabel,
  synthesizeReportGuideFromSession
} from '../shared/qa-utils';
import {
  createId,
  type CaptureAsset,
  type CaptureSession,
  type ExtensionSettings,
  type QaChecklistItem,
  type QaComment,
  type QaGuide,
  type QaItemStatus,
  type ReportFormatTarget,
  type SitemapRun
} from '../shared/types';
import { computeArchiveFolderPrefix, triggerDownload } from './exporter';
import {
  generateQaDetailedMarkdown,
  generateQaHtmlReport,
  generateQaOverviewMarkdown
} from './qa-report';

export interface QaViewHost {
  getSession: () => CaptureSession;
  getAssets: () => CaptureAsset[];
  getSettings: () => ExtensionSettings;
  getZipLayout: () => 'folders' | 'flat' | 'viewport';
  onOpenAsset: (assetId: string) => void;
  onQuickCaptureForItem: (guideId: string, itemId: string) => Promise<void>;
  onOpenImportDialog: (onImport: (raw: string, filename?: string) => Promise<void>) => void;
  showToast: (message: string, isError?: boolean) => void;
}

const STATUS_OPTIONS: Array<{ value: QaItemStatus; label: string; key: string }> = [
  { value: 'ok', label: 'OK', key: '1' },
  { value: 'open', label: 'Open Item', key: '2' },
  { value: 'issue', label: 'Issue Found', key: '3' },
  { value: 'na', label: 'N/A', key: '4' },
  { value: 'untested', label: 'Untested', key: '' }
];

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

export class QaViewController {
  private guides: QaGuide[] = [];
  private sitemapRuns: SitemapRun[] = [];
  private activeGuideId: string | null = null;
  private syntheticGuide: QaGuide | null = null;
  private activeItemId: string | null = null;
  private filterStatus: QaItemStatus | 'all' = 'all';
  private searchQuery = '';
  private showPreview = false;
  private previewLayer: 'overview' | 'detailed' = 'overview';
  private formatTarget: ReportFormatTarget = 'github';
  private showAttachPicker = false;
  private thumbCache = new Map<string, string>();
  private keydownBound: (e: KeyboardEvent) => void;

  constructor(
    private root: HTMLElement,
    private host: QaViewHost
  ) {
    this.keydownBound = (e) => this.handleKeydown(e);
    document.addEventListener('keydown', this.keydownBound);
  }

  destroy(): void {
    document.removeEventListener('keydown', this.keydownBound);
    for (const url of this.thumbCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.thumbCache.clear();
  }

  async refresh(preserveSynthetic = true): Promise<void> {
    const session = this.host.getSession();
    const [guides, runs] = await Promise.all([
      getSessionQaGuides(session.id),
      getSessionSitemaps(session.id)
    ]);
    this.guides = guides;
    this.sitemapRuns = runs;

    if (!preserveSynthetic) {
      this.syntheticGuide = null;
    } else if (this.syntheticGuide && this.syntheticGuide.sessionId !== session.id) {
      this.syntheticGuide = null;
    }

    if (this.syntheticGuide && !this.guides.some((g) => g.id === this.activeGuideId)) {
      this.activeGuideId = this.syntheticGuide.id;
    } else if (!this.guides.some((g) => g.id === this.activeGuideId)) {
      this.activeGuideId = this.guides[0]?.id ?? null;
    }

    const active = this.getActiveGuide();
    if (active && !active.items.some((i) => i.id === this.activeItemId)) {
      this.activeItemId = active.items[0]?.id ?? null;
    } else if (!active) {
      this.activeItemId = null;
    }

    this.render();
    void this.warmThumbs();
  }

  async linkAssetToItem(guideId: string, itemId: string, assetId: string): Promise<void> {
    const guide = this.guides.find((g) => g.id === guideId);
    if (!guide) return;
    const item = guide.items.find((i) => i.id === itemId);
    if (!item) return;
    if (!item.assetIds.includes(assetId)) {
      item.assetIds = [...item.assetIds, assetId];
      item.updatedAt = Date.now();
      guide.updatedAt = Date.now();
      await saveQaGuide(guide);
    }
    this.activeGuideId = guideId;
    this.activeItemId = itemId;
    this.render();
    void this.warmThumbs();
  }

  private getActiveGuide(): QaGuide | null {
    if (this.syntheticGuide && this.activeGuideId === this.syntheticGuide.id) {
      return this.syntheticGuide;
    }
    return this.guides.find((g) => g.id === this.activeGuideId) ?? null;
  }

  private getFilteredItems(guide: QaGuide): QaChecklistItem[] {
    const q = this.searchQuery.trim().toLowerCase();
    return guide.items.filter((item) => {
      if (this.filterStatus !== 'all' && item.status !== this.filterStatus) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q) ||
        (item.description ?? '').toLowerCase().includes(q) ||
        (item.targetUrl ?? '').toLowerCase().includes(q) ||
        item.comments.some((c) => c.text.toLowerCase().includes(q))
      );
    });
  }

  private buildAssetFilenameMap(): Record<string, string> {
    const session = this.host.getSession();
    const assets = this.host.getAssets();
    const settings = this.host.getSettings();
    const layout = this.host.getZipLayout();
    const folderMap = new Map((session.folders ?? []).map((f) => [f.id, f.name]));
    const map: Record<string, string> = {};

    assets.forEach((asset, idx) => {
      const ext =
        asset.kind === 'video' ? (asset.mimeType.includes('webm') ? 'webm' : 'mp4') : 'png';
      const folderName = asset.folderId ? folderMap.get(asset.folderId) : undefined;
      const prefix = computeArchiveFolderPrefix(asset, session, layout, settings.filename.separator);
      const base = buildCaptureFilename(asset, session, settings.filename, ext, {
        index: idx + 1,
        folderName
      });
      map[asset.id] = prefix ? `${prefix}/${base}` : base;
    });
    return map;
  }

  private async warmThumbs(): Promise<void> {
    const assets = this.host.getAssets();
    let added = false;
    for (const asset of assets) {
      if (asset.kind !== 'image' || this.thumbCache.has(asset.id)) continue;
      const blob = await getBlob(asset.blobKey);
      if (!blob) continue;
      this.thumbCache.set(asset.id, URL.createObjectURL(blob));
      added = true;
    }
    if (added && !this.root.hidden) {
      this.render();
    }
  }

  private handleKeydown(e: KeyboardEvent): void {
    if (this.root.hidden) return;
    const tag = (document.activeElement?.tagName ?? '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const guide = this.getActiveGuide();
    if (!guide || guide.items.length === 0) return;

    const filtered = this.getFilteredItems(guide);
    if (filtered.length === 0) return;
    const idx = Math.max(
      0,
      filtered.findIndex((i) => i.id === this.activeItemId)
    );

    if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
      e.preventDefault();
      this.activeItemId = filtered[Math.min(filtered.length - 1, idx + 1)].id;
      this.render();
    } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.activeItemId = filtered[Math.max(0, idx - 1)].id;
      this.render();
    } else if (e.key === '1') {
      e.preventDefault();
      void this.setItemStatus(filtered[idx].id, 'ok');
    } else if (e.key === '2') {
      e.preventDefault();
      void this.setItemStatus(filtered[idx].id, 'open');
    } else if (e.key === '3') {
      e.preventDefault();
      void this.setItemStatus(filtered[idx].id, 'issue');
    } else if (e.key === '4') {
      e.preventDefault();
      void this.setItemStatus(filtered[idx].id, 'na');
    }
  }

  private async persistIfSaved(guide: QaGuide): Promise<void> {
    if (guide.source === 'synthesized' && guide === this.syntheticGuide) {
      // Promote ephemeral compiled guide only when user explicitly clicks Save Guide.
      return;
    }
    guide.updatedAt = Date.now();
    await saveQaGuide(guide);
  }

  private async setItemStatus(itemId: string, status: QaItemStatus): Promise<void> {
    const guide = this.getActiveGuide();
    if (!guide) return;
    const item = guide.items.find((i) => i.id === itemId);
    if (!item) return;
    item.status = status;
    item.updatedAt = Date.now();
    await this.persistIfSaved(guide);
    this.host.showToast(`Marked "${item.title}" as ${statusDisplayLabel(status)}.`);
    this.render();
  }

  private async createManualGuide(): Promise<void> {
    const session = this.host.getSession();
    const title = window.prompt('QA Guide title:', `${session.name} QA Checklist`)?.trim();
    if (!title) return;
    const now = Date.now();
    const guide: QaGuide = {
      id: createId('qag'),
      sessionId: session.id,
      title,
      source: 'manual',
      items: [
        {
          id: createId('qai'),
          section: 'General',
          title: 'Verify primary page loads cleanly',
          status: 'untested',
          comments: [],
          assetIds: [],
          updatedAt: now
        }
      ],
      createdAt: now,
      updatedAt: now
    };
    await saveQaGuide(guide);
    this.syntheticGuide = null;
    this.activeGuideId = guide.id;
    this.activeItemId = guide.items[0].id;
    await this.refresh(false);
  }

  private async handleImport(raw: string, filename?: string): Promise<void> {
    const parsed = parseQaImport(raw, filename);
    if (parsed.items.length === 0) {
      this.host.showToast('No tasks found in imported content.', true);
      return;
    }
    const session = this.host.getSession();
    const now = Date.now();
    const guide: QaGuide = {
      id: createId('qag'),
      sessionId: session.id,
      title: parsed.title,
      source: parsed.source,
      items: parsed.items,
      createdAt: now,
      updatedAt: now
    };
    await saveQaGuide(guide);
    this.syntheticGuide = null;
    this.activeGuideId = guide.id;
    this.activeItemId = guide.items[0]?.id ?? null;
    this.host.showToast(`Imported ${guide.items.length} tasks into "${guide.title}".`);
    await this.refresh(false);
  }

  private async seedFromSitemap(): Promise<void> {
    const latestRun = this.sitemapRuns[0];
    if (!latestRun || latestRun.nodes.length === 0) {
      this.host.showToast('No sitemap crawl available for this project yet.', true);
      return;
    }
    const guide = buildGuideFromSitemapNodes(
      this.host.getSession().id,
      latestRun.nodes,
      `Sitemap QA (${new URL(latestRun.rootOrigin).hostname})`
    );
    await saveQaGuide(guide);
    this.syntheticGuide = null;
    this.activeGuideId = guide.id;
    this.activeItemId = guide.items[0]?.id ?? null;
    this.host.showToast(`Created QA Guide with ${guide.items.length} pages from sitemap.`);
    await this.refresh(false);
  }

  private compileFromProject(): void {
    const session = this.host.getSession();
    const assets = this.host.getAssets();
    const compiled = synthesizeReportGuideFromSession(session, assets, this.sitemapRuns);
    this.syntheticGuide = compiled;
    this.activeGuideId = compiled.id;
    this.activeItemId = compiled.items[0]?.id ?? null;
    this.showPreview = true;
    this.host.showToast(`Compiled overview & supplemental report from ${assets.length} project captures.`);
    this.render();
  }

  private async promoteSyntheticGuide(): Promise<void> {
    if (!this.syntheticGuide) return;
    const now = Date.now();
    const saved: QaGuide = {
      ...this.syntheticGuide,
      id: createId('qag'),
      source: 'manual',
      createdAt: now,
      updatedAt: now
    };
    await saveQaGuide(saved);
    this.syntheticGuide = null;
    this.activeGuideId = saved.id;
    this.activeItemId = saved.items[0]?.id ?? null;
    this.host.showToast(`Saved compiled report as editable QA Guide "${saved.title}".`);
    await this.refresh(false);
  }

  private async downloadHtmlReport(guide: QaGuide): Promise<void> {
    const session = this.host.getSession();
    const assets = this.host.getAssets();
    const filenames = this.buildAssetFilenameMap();
    const dataUrls: Record<string, string> = {};

    for (const item of guide.items) {
      for (const id of item.assetIds) {
        if (dataUrls[id]) continue;
        const asset = assets.find((a) => a.id === id);
        if (!asset || asset.kind !== 'image') continue;
        const blob = await getBlob(asset.blobKey);
        if (!blob) continue;
        dataUrls[id] = await blobToDataUrl(blob);
      }
    }

    const html = generateQaHtmlReport(session, guide, assets, filenames, dataUrls);
    const slug = guide.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'qa-report';
    triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), `${slug}.html`);
    this.host.showToast(`Downloaded ${slug}.html.`);
  }

  private render(): void {
    const guide = this.getActiveGuide();
    const assets = this.host.getAssets();
    const assetMap = new Map(assets.map((a) => [a.id, a]));
    const filenames = this.buildAssetFilenameMap();

    const guideOptions = [
      ...this.guides.map(
        (g) =>
          `<option value="${escapeAttr(g.id)}" ${g.id === this.activeGuideId ? 'selected' : ''}>${escapeAttr(g.title)} (${g.items.length})</option>`
      ),
      ...(this.syntheticGuide
        ? [
            `<option value="${escapeAttr(this.syntheticGuide.id)}" ${this.syntheticGuide.id === this.activeGuideId ? 'selected' : ''}>[Compiled] ${escapeAttr(this.syntheticGuide.title)} (${this.syntheticGuide.items.length})</option>`
          ]
        : [])
    ].join('');

    const topBar = `
      <div class="qa-topbar">
        <div class="qa-topbar-left">
          <select id="qa-guide-select" class="input qa-guide-select" ${this.guides.length === 0 && !this.syntheticGuide ? 'disabled' : ''} aria-label="Select QA guide">
            ${guideOptions || '<option value="">No QA guide (optional)</option>'}
          </select>
          <button type="button" id="qa-btn-new" class="mini-btn">+ New Guide</button>
          <button type="button" id="qa-btn-import" class="mini-btn">Import</button>
          ${this.sitemapRuns.length > 0 ? '<button type="button" id="qa-btn-seed-sitemap" class="mini-btn">Seed Sitemap</button>' : ''}
          <button type="button" id="qa-btn-compile" class="mini-btn" title="Build Overview + Supplemental Report directly from project captures & notes">Compile from Project</button>
          ${
            this.syntheticGuide && this.activeGuideId === this.syntheticGuide.id
              ? '<button type="button" id="qa-btn-save-synth" class="mini-btn">Save as Guide</button>'
              : guide
                ? '<button type="button" id="qa-btn-delete-guide" class="mini-btn danger-text" title="Delete this QA guide">Delete</button>'
                : ''
          }
        </div>
        <div class="qa-topbar-right">
          ${
            guide
              ? `
            <button type="button" id="qa-btn-toggle-preview" class="mini-btn" aria-pressed="${this.showPreview ? 'true' : 'false'}">Preview Report</button>
            <button type="button" id="qa-btn-download-html" class="primary-btn compact-btn">Export HTML</button>
          `
              : ''
          }
        </div>
      </div>
    `;

    if (!guide) {
      this.root.innerHTML = `
        <div class="qa-shell">
          ${topBar}
          <div class="qa-empty-card">
            <h2>QA &amp; Regression Guides (Optional)</h2>
            <p>Track test checklists with inline comments, linked screenshots/recordings, and dual-layer reports. Skipping this tab never blocks capturing, annotating, or exporting your project.</p>
            <div class="qa-empty-actions">
              <button type="button" id="qa-empty-new" class="primary-btn">+ Create QA Guide</button>
              <button type="button" id="qa-empty-import" class="secondary-btn">Import MD / CSV / JSON</button>
              ${this.sitemapRuns.length > 0 ? '<button type="button" id="qa-empty-sitemap" class="secondary-btn">Seed from Sitemap</button>' : ''}
              <button type="button" id="qa-empty-compile" class="secondary-btn">Compile Report from Project (${assets.length} captures)</button>
            </div>
          </div>
        </div>
      `;
      this.bindTopbarHandlers();
      this.root.querySelector('#qa-empty-new')?.addEventListener('click', () => void this.createManualGuide());
      this.root.querySelector('#qa-empty-import')?.addEventListener('click', () =>
        this.host.onOpenImportDialog((raw, name) => this.handleImport(raw, name))
      );
      this.root.querySelector('#qa-empty-sitemap')?.addEventListener('click', () => void this.seedFromSitemap());
      this.root.querySelector('#qa-empty-compile')?.addEventListener('click', () => this.compileFromProject());
      return;
    }

    const summary = computeQaSummary(guide);
    const filtered = this.getFilteredItems(guide);
    const activeItem =
      filtered.find((i) => i.id === this.activeItemId) ??
      guide.items.find((i) => i.id === this.activeItemId) ??
      filtered[0] ??
      null;
    if (activeItem) this.activeItemId = activeItem.id;

    // Group left queue by section
    const grouped = new Map<string, QaChecklistItem[]>();
    for (const item of filtered) {
      const list = grouped.get(item.section) ?? [];
      list.push(item);
      grouped.set(item.section, list);
    }

    const overviewStrip = `
      <div class="qa-overview-strip">
        <div class="qa-verdict qa-verdict-${summary.verdict}">${escapeAttr(summary.verdictLabel)}</div>
        <div class="qa-filter-pills" role="group" aria-label="Filter tasks by status">
          ${(
            [
              ['all', `All ${summary.total}`],
              ['issue', `Issue ${summary.issue}`],
              ['open', `Open ${summary.open}`],
              ['ok', `OK ${summary.ok}`],
              ['untested', `Todo ${summary.untested}`],
              ['na', `N/A ${summary.na}`]
            ] as const
          )
            .map(
              ([val, label]) =>
                `<button type="button" class="qa-filter-pill" data-filter-status="${val}" aria-pressed="${this.filterStatus === val}">${label}</button>`
            )
            .join('')}
        </div>
        <div class="qa-progress-wrap" title="${summary.completionPct}% reviewed">
          <div class="qa-progress-bar"><span style="width:${summary.completionPct}%"></span></div>
          <span class="qa-progress-label">${summary.completionPct}%</span>
        </div>
      </div>
    `;

    const queueHtml =
      grouped.size === 0
        ? '<p class="qa-muted">No tasks match the current filter.</p>'
        : Array.from(grouped.entries())
            .map(
              ([section, items]) => `
            <div class="qa-queue-section">
              <div class="qa-queue-section-title">${escapeAttr(section)}</div>
              ${items
                .map(
                  (item) => `
                <button type="button" class="qa-queue-row ${item.id === activeItem?.id ? 'active' : ''}" data-select-item="${escapeAttr(item.id)}">
                  <span class="qa-dot qa-dot-${item.status}" aria-hidden="true"></span>
                  <span class="qa-queue-title">${escapeAttr(item.title)}</span>
                  <span class="qa-queue-counts">
                    ${item.comments.length > 0 ? `<span title="Comments">💬 ${item.comments.length}</span>` : ''}
                    ${item.assetIds.length > 0 ? `<span title="Evidence">📷 ${item.assetIds.length}</span>` : ''}
                  </span>
                </button>`
                )
                .join('')}
            </div>`
            )
            .join('');

    const inspectorHtml = activeItem
      ? this.renderInspector(activeItem, guide, assets, assetMap, filenames)
      : '<div class="qa-inspector-empty">Select a task from the queue or click <strong>+ Add Task</strong>.</div>';

    const previewMd = this.showPreview
      ? this.previewLayer === 'overview'
        ? generateQaOverviewMarkdown(this.host.getSession(), guide, assets, filenames, this.formatTarget)
        : generateQaDetailedMarkdown(this.host.getSession(), guide, assets, filenames, this.formatTarget)
      : '';

    const previewHtml = this.showPreview
      ? `
      <aside class="qa-preview-drawer" aria-label="Live Dual-Layer Report Preview">
        <div class="qa-preview-header">
          <div class="seg-toggle" role="group" aria-label="Report layer">
            <button type="button" id="qa-prev-overview" aria-pressed="${this.previewLayer === 'overview'}">Overview</button>
            <button type="button" id="qa-prev-detailed" aria-pressed="${this.previewLayer === 'detailed'}">Supplemental</button>
          </div>
          <select id="qa-prev-format" class="mini-select" aria-label="Report format">
            <option value="github" ${this.formatTarget === 'github' ? 'selected' : ''}>GitHub</option>
            <option value="jira" ${this.formatTarget === 'jira' ? 'selected' : ''}>Jira</option>
            <option value="slack" ${this.formatTarget === 'slack' ? 'selected' : ''}>Slack</option>
          </select>
        </div>
        <pre class="qa-preview-code">${escapeAttr(previewMd)}</pre>
        <div class="qa-preview-actions">
          <button type="button" id="qa-btn-copy-md" class="mini-btn">Copy Markdown</button>
          <button type="button" id="qa-btn-dl-overview" class="mini-btn">Overview .md</button>
          <button type="button" id="qa-btn-dl-detailed" class="mini-btn">Detail .md</button>
          <button type="button" id="qa-btn-dl-json" class="mini-btn">JSON</button>
        </div>
      </aside>
    `
      : '';

    this.root.innerHTML = `
      <div class="qa-shell">
        ${topBar}
        ${overviewStrip}
        <div class="qa-workbench ${this.showPreview ? 'with-preview' : ''}">
          <div class="qa-queue-pane">
            <div class="qa-queue-controls">
              <input type="search" id="qa-search" class="input" placeholder="Search tasks… (J/K move, 1–4 triage)" value="${escapeAttr(this.searchQuery)}" aria-label="Search QA tasks" />
              <button type="button" id="qa-btn-add-task" class="mini-btn">+ Task</button>
            </div>
            <div class="qa-queue-list">${queueHtml}</div>
          </div>
          <div class="qa-inspector-pane">${inspectorHtml}</div>
          ${previewHtml}
        </div>
      </div>
    `;

    this.bindTopbarHandlers();
    this.bindWorkbenchHandlers(guide, activeItem);
  }

  private renderInspector(
    item: QaChecklistItem,
    guide: QaGuide,
    allAssets: CaptureAsset[],
    assetMap: Map<string, CaptureAsset>,
    filenames: Record<string, string>
  ): string {
    const linked = item.assetIds
      .map((id) => assetMap.get(id))
      .filter((a): a is CaptureAsset => Boolean(a));

    const statusBtns = STATUS_OPTIONS.map(
      (opt) =>
        `<button type="button" class="qa-status-btn qa-status-${opt.value}" data-set-status="${opt.value}" aria-pressed="${item.status === opt.value}">
          ${opt.key ? `<kbd>${opt.key}</kbd>` : ''} ${opt.label}
        </button>`
    ).join('');

    const commentsHtml =
      item.comments.length === 0
        ? '<p class="qa-muted">No comments yet. Add a note, question, or finding below.</p>'
        : item.comments
            .map(
              (c) => `
            <div class="qa-comment-row">
              <span class="qa-comment-badge qa-comment-${c.kind ?? 'note'}">${c.kind ?? 'note'}</span>
              <span class="qa-comment-text">${escapeAttr(c.text)}</span>
              <button type="button" class="mini-btn danger-text" data-del-comment="${escapeAttr(c.id)}" title="Delete comment">×</button>
            </div>`
            )
            .join('');

    const evidenceHtml =
      linked.length === 0
        ? '<p class="qa-muted">No evidence attached yet. Link an existing capture or take a quick screenshot.</p>'
        : `<div class="qa-evidence-grid">
            ${linked
              .map((a) => {
                const thumb = this.thumbCache.get(a.id);
                const zipPath = filenames[a.id] ?? a.name;
                return `
                <div class="qa-evidence-card">
                  <button type="button" class="qa-thumb-btn" data-open-asset="${escapeAttr(a.id)}" title="Open in Annotate tab">
                    ${
                      thumb
                        ? `<img src="${thumb}" alt="${escapeAttr(a.name)}" />`
                        : `<div class="qa-thumb-placeholder">${a.kind === 'video' ? '🎬 Video' : '🖼 Image'}</div>`
                    }
                  </button>
                  <div class="qa-evidence-meta">
                    <strong>${escapeAttr(a.name)}</strong>
                    <code title="Relative file / ZIP path">${escapeAttr(zipPath)}</code>
                    <div class="qa-evidence-actions">
                      <button type="button" class="link-btn" data-open-asset="${escapeAttr(a.id)}">Annotate</button>
                      <button type="button" class="link-btn danger-text" data-unlink-asset="${escapeAttr(a.id)}">Unlink</button>
                    </div>
                  </div>
                </div>`;
              })
              .join('')}
          </div>`;

    const attachPickerHtml = this.showAttachPicker
      ? `<div class="qa-attach-picker">
          ${
            allAssets.length === 0
              ? '<p class="qa-muted">No captures in this project yet.</p>'
              : allAssets
                  .map(
                    (a) => `
                  <label class="qa-attach-option">
                    <input type="checkbox" data-toggle-asset="${escapeAttr(a.id)}" ${item.assetIds.includes(a.id) ? 'checked' : ''} />
                    <span>${escapeAttr(a.name)} (${a.metadata.viewportWidth}×${a.metadata.viewportHeight})</span>
                  </label>`
                  )
                  .join('')
          }
        </div>`
      : '';

    return `
      <div class="qa-inspector-header">
        <div class="qa-inspector-meta">
          <span class="qa-section-chip">${escapeAttr(item.section)}</span>
          ${item.targetUrl ? `<a class="qa-url-link" href="${escapeAttr(item.targetUrl)}" target="_blank" rel="noopener noreferrer">${escapeAttr(item.targetUrl)}</a>` : ''}
        </div>
        <input type="text" id="qa-item-title-input" class="input qa-title-input" value="${escapeAttr(item.title)}" aria-label="Task title" />
        <div class="qa-status-row" role="group" aria-label="Task status">${statusBtns}</div>
      </div>

      <div class="qa-detail-grid">
        <label class="field">
          <span>Section</span>
          <input type="text" id="qa-item-section-input" class="input" value="${escapeAttr(item.section)}" />
        </label>
        <label class="field">
          <span>Target URL</span>
          <input type="url" id="qa-item-url-input" class="input" value="${escapeAttr(item.targetUrl ?? '')}" placeholder="https://…" />
        </label>
      </div>
      <label class="field">
        <span>Expected Behavior / Verification Note</span>
        <textarea id="qa-item-expected-input" class="input textarea" rows="2" placeholder="What should happen when this check passes?">${escapeAttr(item.expected ?? '')}</textarea>
      </label>

      <div class="qa-block">
        <div class="row-between">
          <h3>Inline Comments (${item.comments.length})</h3>
        </div>
        <div class="qa-comments-list">${commentsHtml}</div>
        <div class="qa-comment-composer">
          <select id="qa-comment-kind" class="mini-select" aria-label="Comment type">
            <option value="note">Note</option>
            <option value="question">Open Question</option>
            <option value="issue">Issue</option>
          </select>
          <input type="text" id="qa-comment-input" class="input" placeholder="Append observation, open item, or issue detail…" />
          <button type="button" id="qa-btn-add-comment" class="primary-btn compact-btn">Add</button>
        </div>
      </div>

      <div class="qa-block">
        <div class="row-between">
          <h3>Substantiating Evidence (${linked.length})</h3>
          <div class="inline-btns">
            <button type="button" id="qa-btn-attach" class="mini-btn">${this.showAttachPicker ? 'Done' : '+ Attach Existing'}</button>
            ${
              guide.source !== 'synthesized'
                ? '<button type="button" id="qa-btn-quick-capture" class="mini-btn">Quick Capture</button>'
                : ''
            }
          </div>
        </div>
        ${attachPickerHtml}
        ${evidenceHtml}
      </div>

      <div class="qa-inspector-footer">
        <span class="qa-muted">Shortcuts: <kbd>J</kbd>/<kbd>K</kbd> next/prev · <kbd>1</kbd> OK · <kbd>2</kbd> Open · <kbd>3</kbd> Issue · <kbd>4</kbd> N/A</span>
        <button type="button" id="qa-btn-del-item" class="mini-btn danger-text">Delete Task</button>
      </div>
    `;
  }

  private bindTopbarHandlers(): void {
    this.root.querySelector('#qa-guide-select')?.addEventListener('change', (e) => {
      const id = (e.target as HTMLSelectElement).value;
      if (!id) return;
      this.activeGuideId = id;
      const active = this.getActiveGuide();
      this.activeItemId = active?.items[0]?.id ?? null;
      this.render();
    });

    this.root.querySelector('#qa-btn-new')?.addEventListener('click', () => void this.createManualGuide());
    this.root.querySelector('#qa-btn-import')?.addEventListener('click', () =>
      this.host.onOpenImportDialog((raw, name) => this.handleImport(raw, name))
    );
    this.root.querySelector('#qa-btn-seed-sitemap')?.addEventListener('click', () => void this.seedFromSitemap());
    this.root.querySelector('#qa-btn-compile')?.addEventListener('click', () => this.compileFromProject());
    this.root.querySelector('#qa-btn-save-synth')?.addEventListener('click', () => void this.promoteSyntheticGuide());

    this.root.querySelector('#qa-btn-delete-guide')?.addEventListener('click', async () => {
      const active = this.getActiveGuide();
      if (!active || active.source === 'synthesized') return;
      if (!window.confirm(`Delete QA Guide "${active.title}"?`)) return;
      await deleteQaGuide(active.id);
      this.activeGuideId = null;
      await this.refresh(false);
    });

    this.root.querySelector('#qa-btn-toggle-preview')?.addEventListener('click', () => {
      this.showPreview = !this.showPreview;
      this.render();
    });

    this.root.querySelector('#qa-btn-download-html')?.addEventListener('click', () => {
      const active = this.getActiveGuide();
      if (active) void this.downloadHtmlReport(active);
    });
  }

  private bindWorkbenchHandlers(guide: QaGuide, activeItem: QaChecklistItem | null): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-filter-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filterStatus = btn.dataset.filterStatus as QaItemStatus | 'all';
        this.render();
      });
    });

    this.root.querySelector('#qa-search')?.addEventListener('input', (e) => {
      this.searchQuery = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart ?? this.searchQuery.length;
      this.render();
      const input = this.root.querySelector('#qa-search') as HTMLInputElement | null;
      if (input) {
        input.focus();
        input.setSelectionRange(pos, pos);
      }
    });

    this.root.querySelector('#qa-btn-add-task')?.addEventListener('click', async () => {
      const title = window.prompt('Task title:')?.trim();
      if (!title) return;
      const section = window.prompt('Section / group:', activeItem?.section || 'General')?.trim() || 'General';
      const item: QaChecklistItem = {
        id: createId('qai'),
        section,
        title,
        status: 'untested',
        comments: [],
        assetIds: [],
        updatedAt: Date.now()
      };
      guide.items.push(item);
      await this.persistIfSaved(guide);
      this.activeItemId = item.id;
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-select-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeItemId = btn.dataset.selectItem ?? null;
        this.showAttachPicker = false;
        this.render();
      });
    });

    // Live Report Preview handlers
    this.root.querySelector('#qa-prev-overview')?.addEventListener('click', () => {
      this.previewLayer = 'overview';
      this.render();
    });
    this.root.querySelector('#qa-prev-detailed')?.addEventListener('click', () => {
      this.previewLayer = 'detailed';
      this.render();
    });
    this.root.querySelector('#qa-prev-format')?.addEventListener('change', (e) => {
      this.formatTarget = (e.target as HTMLSelectElement).value as ReportFormatTarget;
      this.render();
    });
    this.root.querySelector('#qa-btn-copy-md')?.addEventListener('click', async () => {
      const assets = this.host.getAssets();
      const filenames = this.buildAssetFilenameMap();
      const md =
        this.previewLayer === 'overview'
          ? generateQaOverviewMarkdown(this.host.getSession(), guide, assets, filenames, this.formatTarget)
          : generateQaDetailedMarkdown(this.host.getSession(), guide, assets, filenames, this.formatTarget);
      await navigator.clipboard.writeText(md);
      this.host.showToast(`Copied ${this.previewLayer} markdown.`);
    });
    this.root.querySelector('#qa-btn-dl-overview')?.addEventListener('click', () => {
      const md = generateQaOverviewMarkdown(
        this.host.getSession(),
        guide,
        this.host.getAssets(),
        this.buildAssetFilenameMap(),
        this.formatTarget
      );
      triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'QA_OVERVIEW.md');
    });
    this.root.querySelector('#qa-btn-dl-detailed')?.addEventListener('click', () => {
      const md = generateQaDetailedMarkdown(
        this.host.getSession(),
        guide,
        this.host.getAssets(),
        this.buildAssetFilenameMap(),
        this.formatTarget
      );
      triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'QA_DETAILED.md');
    });
    this.root.querySelector('#qa-btn-dl-json')?.addEventListener('click', () => {
      const json = JSON.stringify(guide, null, 2);
      triggerDownload(new Blob([json], { type: 'application/json;charset=utf-8' }), 'qa-guide.json');
    });

    if (!activeItem) return;

    this.root.querySelectorAll<HTMLButtonElement>('[data-set-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void this.setItemStatus(activeItem.id, btn.dataset.setStatus as QaItemStatus);
      });
    });

    this.root.querySelector('#qa-item-title-input')?.addEventListener('change', async (e) => {
      const val = (e.target as HTMLInputElement).value.trim();
      if (!val) return;
      activeItem.title = val;
      activeItem.updatedAt = Date.now();
      await this.persistIfSaved(guide);
      this.render();
    });

    this.root.querySelector('#qa-item-section-input')?.addEventListener('change', async (e) => {
      activeItem.section = (e.target as HTMLInputElement).value.trim() || 'General';
      activeItem.updatedAt = Date.now();
      await this.persistIfSaved(guide);
      this.render();
    });

    this.root.querySelector('#qa-item-url-input')?.addEventListener('change', async (e) => {
      activeItem.targetUrl = (e.target as HTMLInputElement).value.trim() || undefined;
      activeItem.updatedAt = Date.now();
      await this.persistIfSaved(guide);
      this.render();
    });

    this.root.querySelector('#qa-item-expected-input')?.addEventListener('change', async (e) => {
      activeItem.expected = (e.target as HTMLTextAreaElement).value.trim() || undefined;
      activeItem.updatedAt = Date.now();
      await this.persistIfSaved(guide);
    });

    const addComment = async () => {
      const input = this.root.querySelector('#qa-comment-input') as HTMLInputElement | null;
      const kindSel = this.root.querySelector('#qa-comment-kind') as HTMLSelectElement | null;
      const text = input?.value.trim() ?? '';
      if (!text) return;
      const comment: QaComment = {
        id: createId('qac'),
        text,
        kind: (kindSel?.value as QaComment['kind']) ?? 'note',
        createdAt: Date.now()
      };
      activeItem.comments.push(comment);
      activeItem.updatedAt = Date.now();
      await this.persistIfSaved(guide);
      this.render();
    };

    this.root.querySelector('#qa-btn-add-comment')?.addEventListener('click', () => void addComment());
    this.root.querySelector('#qa-comment-input')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') {
        e.preventDefault();
        void addComment();
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-del-comment]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        activeItem.comments = activeItem.comments.filter((c) => c.id !== btn.dataset.delComment);
        activeItem.updatedAt = Date.now();
        await this.persistIfSaved(guide);
        this.render();
      });
    });

    this.root.querySelector('#qa-btn-attach')?.addEventListener('click', () => {
      this.showAttachPicker = !this.showAttachPicker;
      this.render();
    });

    this.root.querySelectorAll<HTMLInputElement>('[data-toggle-asset]').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const assetId = chk.dataset.toggleAsset!;
        if (chk.checked) {
          if (!activeItem.assetIds.includes(assetId)) activeItem.assetIds.push(assetId);
        } else {
          activeItem.assetIds = activeItem.assetIds.filter((id) => id !== assetId);
        }
        activeItem.updatedAt = Date.now();
        await this.persistIfSaved(guide);
        this.render();
      });
    });

    this.root.querySelector('#qa-btn-quick-capture')?.addEventListener('click', () => {
      void this.host.onQuickCaptureForItem(guide.id, activeItem.id);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-open-asset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.openAsset;
        if (id) this.host.onOpenAsset(id);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-unlink-asset]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.unlinkAsset;
        activeItem.assetIds = activeItem.assetIds.filter((a) => a !== id);
        activeItem.updatedAt = Date.now();
        await this.persistIfSaved(guide);
        this.render();
      });
    });

    this.root.querySelector('#qa-btn-del-item')?.addEventListener('click', async () => {
      guide.items = guide.items.filter((i) => i.id !== activeItem.id);
      this.activeItemId = guide.items[0]?.id ?? null;
      await this.persistIfSaved(guide);
      this.render();
    });
  }
}
