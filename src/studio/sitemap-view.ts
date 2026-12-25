import { ext } from '../shared/browser-api';
import { deleteSitemapRun, getBlob, getSessionSitemaps } from '../shared/db';
import { buildSitemapTree, type SitemapTreeNode } from '../shared/sitemap-utils';
import type {
  CaptureAsset,
  CaptureSession,
  ExtensionSettings,
  SitemapCrawlConfig,
  SitemapNode,
  SitemapRun
} from '../shared/types';

export interface SitemapViewCallbacks {
  getSession: () => CaptureSession;
  getAssets: () => CaptureAsset[];
  getSettings: () => ExtensionSettings;
  onOpenAsset: (assetId: string) => Promise<void>;
  showToast: (msg: string, isError?: boolean) => void;
}

export class SitemapViewController {
  private container: HTMLElement;
  private cb: SitemapViewCallbacks;
  private runs: SitemapRun[] = [];
  private activeRun: SitemapRun | null = null;
  private selectedNodeUrl: string | null = null;
  private collapsedPaths = new Set<string>();
  private thumbUrls: string[] = [];
  private selectedPresetIds = new Set<string>();

  // Controlled form state so progress updates don't wipe user inputs
  private seedUrl = '';
  private useSitemapXml = true;
  private crawlLinks = true;
  private captureScreenshots = true;
  private captureMode: 'visible' | 'fullpage' = 'visible';
  private maxPages = 20;
  private maxDepth = 3;
  private excludePatternsRaw = '';

  constructor(container: HTMLElement, cb: SitemapViewCallbacks) {
    this.container = container;
    this.cb = cb;
  }

  private clearThumbs(): void {
    for (const u of this.thumbUrls) URL.revokeObjectURL(u);
    this.thumbUrls = [];
  }

  async init(): Promise<void> {
    const settings = this.cb.getSettings();
    this.selectedPresetIds = new Set(
      settings.viewportPresets.filter((p) => p.enabledByDefault).map((p) => p.id)
    );
    if (this.selectedPresetIds.size === 0 && settings.viewportPresets[0]) {
      this.selectedPresetIds.add(settings.viewportPresets[0].id);
    }

    if (!this.seedUrl) {
      try {
        const tabs = await ext.tabs.query({});
        const studioBase = ext.runtime.getURL('studio.html');
        const firstWeb = tabs.find(
          (t) => t.url && /^https?:\/\//i.test(t.url) && !t.url.startsWith(studioBase)
        );
        if (firstWeb?.url) this.seedUrl = firstWeb.url;
      } catch {
        // ignore
      }
    }

    await this.reloadRuns();
  }

  async reloadRuns(): Promise<void> {
    this.runs = await getSessionSitemaps(this.cb.getSession().id);
    if (this.activeRun) {
      this.activeRun = this.runs.find((r) => r.id === this.activeRun!.id) ?? this.runs[0] ?? null;
    } else {
      this.activeRun = this.runs[0] ?? null;
    }
    await this.render();
  }

  handleProgress(run: SitemapRun): void {
    if (run.sessionId !== this.cb.getSession().id) return;
    const idx = this.runs.findIndex((r) => r.id === run.id);
    if (idx === -1) this.runs.unshift(run);
    else this.runs[idx] = run;
    this.activeRun = run;
    void this.render();
  }

  async render(): Promise<void> {
    this.clearThumbs();
    this.container.replaceChildren();

    const layout = document.createElement('div');
    layout.className = 'sitemap-layout';

    layout.appendChild(this.renderControlsBar());

    const split = document.createElement('div');
    split.className = 'sitemap-split';

    const treePanel = document.createElement('div');
    treePanel.className = 'sitemap-tree-panel';

    const inspector = document.createElement('aside');
    inspector.className = 'sitemap-inspector';

    if (!this.activeRun || this.activeRun.nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state inline-empty';
      empty.innerHTML =
        '<h3>No sitemap crawled yet</h3><p class="muted">Enter a site URL above and click <strong>Start Safe Crawl</strong>. Defect Studio reads <code>sitemap.xml</code>, <code>robots.txt</code>, and same-origin links without clicking buttons or modifying any data.</p>';
      treePanel.appendChild(empty);
      inspector.innerHTML = '<p class="muted small">Select a page node to inspect findings and view captured screenshots.</p>';
    } else {
      treePanel.appendChild(this.renderRunSummaryBar(this.activeRun));
      const treeRoots = buildSitemapTree(this.activeRun.nodes);
      const treeEl = document.createElement('div');
      treeEl.className = 'sm-tree';
      for (const root of treeRoots) {
        treeEl.appendChild(this.renderTreeNode(root, 0));
      }
      treePanel.appendChild(treeEl);

      const selectedNode = this.activeRun.nodes.find((n) => n.normalizedUrl === this.selectedNodeUrl) ?? null;
      await this.renderInspector(inspector, selectedNode);
    }

    split.append(treePanel, inspector);
    layout.appendChild(split);
    this.container.appendChild(layout);
  }

  private renderControlsBar(): HTMLElement {
    const settings = this.cb.getSettings();
    const isRunning = this.activeRun?.status === 'running';
    const isPaused = this.activeRun?.status === 'paused';

    const card = document.createElement('section');
    card.className = 'panel-card sitemap-controls';

    const topRow = document.createElement('div');
    topRow.className = 'sitemap-top-row';

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'input';
    urlInput.placeholder = 'https://example.com';
    urlInput.value = this.seedUrl;
    urlInput.style.flex = '1';
    urlInput.addEventListener('input', () => {
      this.seedUrl = urlInput.value;
    });

    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'primary-btn';
    runBtn.textContent = isRunning ? 'Crawling…' : 'Start Safe Crawl';
    runBtn.disabled = isRunning || isPaused;
    runBtn.addEventListener('click', () => void this.startCrawl());

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'ghost-btn';
    pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    pauseBtn.hidden = !isRunning && !isPaused;
    pauseBtn.addEventListener('click', () => {
      void ext.runtime.sendMessage({
        type: isPaused ? 'SITEMAP_RESUME_CRAWL' : 'SITEMAP_PAUSE_CRAWL'
      });
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ghost-btn danger-text';
    cancelBtn.textContent = 'Stop';
    cancelBtn.hidden = !isRunning && !isPaused;
    cancelBtn.addEventListener('click', () => {
      void ext.runtime.sendMessage({ type: 'SITEMAP_CANCEL_CRAWL' });
    });

    topRow.append(urlInput, runBtn, pauseBtn, cancelBtn);

    const optRow = document.createElement('div');
    optRow.className = 'sitemap-options-row';

    const mkCheck = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const lbl = document.createElement('label');
      lbl.className = 'inline-check';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = checked;
      inp.addEventListener('change', () => onChange(inp.checked));
      lbl.append(inp, document.createTextNode(label));
      return lbl;
    };

    const maxPagesInput = document.createElement('input');
    maxPagesInput.type = 'number';
    maxPagesInput.className = 'input num-in';
    maxPagesInput.min = '1';
    maxPagesInput.max = '200';
    maxPagesInput.value = String(this.maxPages);
    maxPagesInput.addEventListener('input', () => {
      this.maxPages = Math.max(1, Math.min(200, Number(maxPagesInput.value) || 20));
    });

    const maxDepthInput = document.createElement('input');
    maxDepthInput.type = 'number';
    maxDepthInput.className = 'input num-in';
    maxDepthInput.min = '0';
    maxDepthInput.max = '8';
    maxDepthInput.value = String(this.maxDepth);
    maxDepthInput.addEventListener('input', () => {
      this.maxDepth = Math.max(0, Math.min(8, Number(maxDepthInput.value) || 0));
    });

    const modeSel = document.createElement('select');
    modeSel.className = 'mini-select';
    for (const [val, lbl] of [['visible', 'Visible'], ['fullpage', 'Full Page']] as const) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (this.captureMode === val) o.selected = true;
      modeSel.appendChild(o);
    }
    modeSel.addEventListener('change', () => {
      this.captureMode = modeSel.value as 'visible' | 'fullpage';
    });

    const exclInput = document.createElement('input');
    exclInput.type = 'text';
    exclInput.className = 'input';
    exclInput.placeholder = 'Exclude patterns (comma-separated, e.g. /admin, /api)';
    exclInput.value = this.excludePatternsRaw;
    exclInput.style.minWidth = '200px';
    exclInput.addEventListener('input', () => {
      this.excludePatternsRaw = exclInput.value;
    });

    const maxPagesWrap = document.createElement('label');
    maxPagesWrap.className = 'inline-group small muted';
    maxPagesWrap.append(document.createTextNode('Max pages:'), maxPagesInput);

    const maxDepthWrap = document.createElement('label');
    maxDepthWrap.className = 'inline-group small muted';
    maxDepthWrap.append(document.createTextNode('Depth:'), maxDepthInput);

    optRow.append(
      mkCheck('Use sitemap.xml / robots.txt', this.useSitemapXml, (v) => (this.useSitemapXml = v)),
      mkCheck('Crawl safe links', this.crawlLinks, (v) => (this.crawlLinks = v)),
      mkCheck('Capture QA screenshots', this.captureScreenshots, (v) => {
        this.captureScreenshots = v;
        void this.render();
      }),
      modeSel,
      maxPagesWrap,
      maxDepthWrap,
      exclInput
    );

    card.append(topRow, optRow);

    if (this.captureScreenshots) {
      const vpRow = document.createElement('div');
      vpRow.className = 'sitemap-vp-row';
      const lbl = document.createElement('span');
      lbl.className = 'sub-label';
      lbl.textContent = 'Resolutions / Devices:';
      vpRow.appendChild(lbl);

      for (const preset of settings.viewportPresets) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'preset-toggle-chip';
        const active = this.selectedPresetIds.has(preset.id);
        chip.setAttribute('aria-pressed', String(active));
        chip.textContent = `${preset.name} (${preset.width}×${preset.height})`;
        chip.addEventListener('click', () => {
          if (this.selectedPresetIds.has(preset.id)) this.selectedPresetIds.delete(preset.id);
          else this.selectedPresetIds.add(preset.id);
          chip.setAttribute('aria-pressed', String(this.selectedPresetIds.has(preset.id)));
        });
        vpRow.appendChild(chip);
      }
      card.appendChild(vpRow);
    }

    if (this.runs.length > 1) {
      const histRow = document.createElement('div');
      histRow.className = 'inline-group';
      const hLbl = document.createElement('span');
      hLbl.className = 'sub-label';
      hLbl.textContent = 'Saved crawls:';
      const hSel = document.createElement('select');
      hSel.className = 'mini-select';
      for (const r of this.runs) {
        const o = document.createElement('option');
        o.value = r.id;
        o.textContent = `${r.rootOrigin} — ${r.nodes.length} URLs (${r.status})`;
        if (r.id === this.activeRun?.id) o.selected = true;
        hSel.appendChild(o);
      }
      hSel.addEventListener('change', () => {
        this.activeRun = this.runs.find((r) => r.id === hSel.value) ?? null;
        this.selectedNodeUrl = null;
        void this.render();
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-btn danger-text';
      delBtn.textContent = 'Delete crawl';
      delBtn.addEventListener('click', async () => {
        if (!this.activeRun) return;
        await deleteSitemapRun(this.activeRun.id);
        this.activeRun = null;
        this.selectedNodeUrl = null;
        await this.reloadRuns();
      });
      histRow.append(hLbl, hSel, delBtn);
      card.appendChild(histRow);
    }

    return card;
  }

  private renderRunSummaryBar(run: SitemapRun): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'sm-summary-bar';

    const ok = run.nodes.filter((n) => n.status === 'ok').length;
    const warn = run.nodes.filter((n) => n.status === 'warning').length;
    const err = run.nodes.filter((n) => n.status === 'error').length;
    const shots = run.nodes.reduce((sum, n) => sum + n.assetIds.length, 0);

    const statusBadge = document.createElement('span');
    statusBadge.className = `sm-status-pill status-${run.status}`;
    statusBadge.textContent = run.status.toUpperCase();

    const meta = document.createElement('span');
    meta.className = 'small muted';
    meta.textContent = `${run.nodes.length} URLs · ${ok} ok · ${warn} warn · ${err} err · ${shots} screenshots`;

    bar.append(statusBadge, meta);
    if (run.errorMessage) {
      const e = document.createElement('span');
      e.className = 'small danger-text';
      e.textContent = run.errorMessage;
      bar.appendChild(e);
    }
    return bar;
  }

  private renderTreeNode(item: SitemapTreeNode, depth: number): HTMLElement {
    const container = document.createElement('div');
    container.className = 'sm-tree-branch';

    const hasChildren = item.children.length > 0;
    const isCollapsed = this.collapsedPaths.has(item.fullPath);

    const row = document.createElement('div');
    row.className = `sm-tree-row${item.node && item.node.normalizedUrl === this.selectedNodeUrl ? ' selected' : ''}`;
    row.style.paddingLeft = `${depth * 18 + 8}px`;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'sm-toggle';
    toggle.textContent = hasChildren ? (isCollapsed ? '▸' : '▾') : '·';
    toggle.disabled = !hasChildren;
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isCollapsed) this.collapsedPaths.delete(item.fullPath);
      else this.collapsedPaths.add(item.fullPath);
      void this.render();
    });

    const dot = document.createElement('span');
    const dotStatus = item.node?.status ?? item.rolledUpStatus;
    dot.className = `sm-dot status-${dotStatus}`;
    dot.title = `Status: ${dotStatus}`;

    const label = document.createElement('span');
    label.className = 'sm-label';
    label.textContent = item.label;
    if (item.node?.title) {
      label.title = `${item.node.title} — ${item.node.url}`;
    }

    const cues = document.createElement('span');
    cues.className = 'sm-cues';

    const shotCount = item.node?.assetIds.length ?? 0;
    if (shotCount > 0) {
      const cam = document.createElement('span');
      cam.className = 'sm-cue shot';
      cam.textContent = `📷 ${shotCount}`;
      cam.title = `${shotCount} screenshot${shotCount === 1 ? '' : 's'} captured`;
      cues.appendChild(cam);
    } else if (item.totalAssets > 0) {
      const sub = document.createElement('span');
      sub.className = 'sm-cue muted-cue';
      sub.textContent = `(${item.totalAssets})`;
      cues.appendChild(sub);
    }

    const nodeErrors = item.node?.findings.filter((f) => f.level === 'error').length ?? 0;
    const nodeWarns = item.node?.findings.filter((f) => f.level === 'warning').length ?? 0;
    const nodeInfo = item.node?.findings.filter((f) => f.level === 'info').length ?? 0;

    if (nodeErrors > 0) {
      const b = document.createElement('span');
      b.className = 'sm-cue err';
      b.textContent = `✕ ${nodeErrors}`;
      cues.appendChild(b);
    }
    if (nodeWarns > 0) {
      const b = document.createElement('span');
      b.className = 'sm-cue warn';
      b.textContent = `⚠ ${nodeWarns}`;
      cues.appendChild(b);
    }
    if (nodeInfo > 0 && nodeErrors === 0 && nodeWarns === 0) {
      const b = document.createElement('span');
      b.className = 'sm-cue info';
      b.textContent = `i ${nodeInfo}`;
      cues.appendChild(b);
    }

    row.append(toggle, dot, label, cues);
    if (item.node) {
      row.addEventListener('click', () => {
        this.selectedNodeUrl = item.node!.normalizedUrl;
        void this.render();
      });
    }
    container.appendChild(row);

    if (hasChildren && !isCollapsed) {
      for (const child of item.children) {
        container.appendChild(this.renderTreeNode(child, depth + 1));
      }
    }

    return container;
  }

  private async renderInspector(inspector: HTMLElement, node: SitemapNode | null): Promise<void> {
    if (!node) {
      inspector.innerHTML =
        '<p class="muted small">Click any page node in the tree to inspect status, findings, and captured screenshots.</p>';
      return;
    }

    const header = document.createElement('div');
    header.className = 'inspector-head';
    const title = document.createElement('h3');
    title.textContent = node.title || node.url;
    const urlEl = document.createElement('a');
    urlEl.href = node.url;
    urlEl.target = '_blank';
    urlEl.rel = 'noopener noreferrer';
    urlEl.className = 'mono inspector-url';
    urlEl.textContent = node.url;
    header.append(title, urlEl);

    const pills = document.createElement('div');
    pills.className = 'inspector-pills';
    const sPill = document.createElement('span');
    sPill.className = `sm-status-pill status-${node.status}`;
    sPill.textContent = node.status.toUpperCase();
    const srcPill = document.createElement('span');
    srcPill.className = 'tag-chip';
    srcPill.textContent = node.source;
    pills.append(sPill, srcPill);
    if (typeof node.httpStatus === 'number') {
      const hPill = document.createElement('span');
      hPill.className = 'tag-chip';
      hPill.textContent = `HTTP ${node.httpStatus}`;
      pills.appendChild(hPill);
    }

    inspector.append(header, pills);

    // Findings
    const fTitle = document.createElement('h4');
    fTitle.textContent = `Findings (${node.findings.length})`;
    inspector.appendChild(fTitle);

    if (node.findings.length === 0) {
      const okMsg = document.createElement('p');
      okMsg.className = 'muted small';
      okMsg.textContent = 'No errors or warnings recorded on this page.';
      inspector.appendChild(okMsg);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'findings-list';
      for (const f of node.findings) {
        const li = document.createElement('li');
        li.className = `finding-item level-${f.level}`;
        li.textContent = `[${f.code}] ${f.message}`;
        ul.appendChild(li);
      }
      inspector.appendChild(ul);
    }

    // Screenshots
    const allAssets = this.cb.getAssets();
    const nodeAssets = node.assetIds
      .map((id) => allAssets.find((a) => a.id === id))
      .filter((a): a is CaptureAsset => Boolean(a));

    const sTitle = document.createElement('h4');
    sTitle.textContent = `Screenshots (${nodeAssets.length})`;
    inspector.appendChild(sTitle);

    if (nodeAssets.length === 0) {
      const noShot = document.createElement('p');
      noShot.className = 'muted small';
      noShot.textContent = 'No screenshots captured for this node.';
      inspector.appendChild(noShot);
    } else {
      const grid = document.createElement('div');
      grid.className = 'inspector-thumbs';
      for (const asset of nodeAssets) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'match-card';
        const blob = await getBlob(asset.blobKey);
        if (blob) {
          const url = URL.createObjectURL(blob);
          this.thumbUrls.push(url);
          const img = document.createElement('img');
          img.src = url;
          img.alt = asset.name;
          img.className = 'match-thumb';
          btn.appendChild(img);
        }
        const lbl = document.createElement('div');
        lbl.className = 'match-title';
        lbl.textContent = asset.metadata.presetName || asset.name;
        const dim = document.createElement('div');
        dim.className = 'muted small';
        dim.textContent = `${asset.metadata.viewportWidth}×${asset.metadata.viewportHeight}`;
        btn.append(lbl, dim);
        btn.addEventListener('click', () => {
          void this.cb.onOpenAsset(asset.id);
        });
        grid.appendChild(btn);
      }
      inspector.appendChild(grid);
    }
  }

  private async startCrawl(): Promise<void> {
    const trimmed = this.seedUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      this.cb.showToast('Enter a valid http:// or https:// starting URL.', true);
      return;
    }
    if (this.captureScreenshots && this.selectedPresetIds.size === 0) {
      this.cb.showToast('Select at least one viewport resolution, or uncheck Capture QA screenshots.', true);
      return;
    }
    const config: SitemapCrawlConfig = {
      seedUrl: trimmed,
      useSitemapXml: this.useSitemapXml,
      crawlLinks: this.crawlLinks,
      maxPages: this.maxPages,
      maxDepth: this.maxDepth,
      excludePatterns: this.excludePatternsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      captureScreenshots: this.captureScreenshots,
      captureMode: this.captureMode,
      presetIds: Array.from(this.selectedPresetIds),
      settleMs: this.cb.getSettings().matrixSettleMs
    };

    const res = await ext.runtime.sendMessage<{ ok: boolean; error?: string }>({
      type: 'SITEMAP_START_CRAWL',
      sessionId: this.cb.getSession().id,
      config
    });
    if (!res?.ok) {
      this.cb.showToast(res?.error ?? 'Could not start sitemap crawl.', true);
      return;
    }
    this.cb.showToast('Safe sitemap crawl started in background window.');
  }
}
