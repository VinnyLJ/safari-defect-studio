import { getBlob, listAllAssets, listSessions } from '../shared/db';
import { aggregateTagUsage, normalizeTags, type TagUsageStat } from '../shared/tags';
import type { CaptureAsset, CaptureSession, ZipExportLayout } from '../shared/types';

export interface ProjectsViewCallbacks {
  getSession: () => CaptureSession;
  getExportLayout: () => ZipExportLayout;
  setExportLayout: (layout: ZipExportLayout) => void;
  onSaveProjectMeta: (name: string, description: string) => Promise<void>;
  onOpenAsset: (sessionId: string, assetId: string) => Promise<void>;
  onFilterTrayByTag: (tag: string) => void;
  showToast: (msg: string, isError?: boolean) => void;
}

export class ProjectsViewController {
  private container: HTMLElement;
  private cb: ProjectsViewCallbacks;
  private selectedTag: string | null = null;
  private thumbUrls: string[] = [];

  constructor(container: HTMLElement, cb: ProjectsViewCallbacks) {
    this.container = container;
    this.cb = cb;
  }

  private clearThumbs(): void {
    for (const u of this.thumbUrls) URL.revokeObjectURL(u);
    this.thumbUrls = [];
  }

  async render(): Promise<void> {
    this.clearThumbs();
    const session = this.cb.getSession();
    const [sessions, allAssets] = await Promise.all([listSessions(), listAllAssets()]);
    const stats = aggregateTagUsage(sessions, allAssets, session.id);

    this.container.replaceChildren();

    const wrap = document.createElement('div');
    wrap.className = 'projects-layout';

    // Active Project Card
    const projCard = document.createElement('section');
    projCard.className = 'panel-card';
    const projHeader = document.createElement('h2');
    projHeader.textContent = 'Project Details';

    const form = document.createElement('form');
    form.className = 'project-meta-form';
    const titleLabel = document.createElement('label');
    titleLabel.className = 'field';
    titleLabel.innerHTML = '<span>Project Title</span>';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'input';
    titleInput.value = session.name;
    titleInput.required = true;
    titleLabel.appendChild(titleInput);

    const descLabel = document.createElement('label');
    descLabel.className = 'field';
    descLabel.innerHTML = '<span>Description</span>';
    const descInput = document.createElement('textarea');
    descInput.className = 'input textarea';
    descInput.rows = 3;
    descInput.placeholder = 'Goals, scope, environment, ticket links, or QA notes for this project…';
    descInput.value = session.description ?? '';
    descLabel.appendChild(descInput);

    const row = document.createElement('div');
    row.className = 'row-between';

    const layoutWrap = document.createElement('label');
    layoutWrap.className = 'inline-group';
    const layoutLbl = document.createElement('span');
    layoutLbl.className = 'sub-label';
    layoutLbl.textContent = 'Default ZIP Layout:';
    const layoutSel = document.createElement('select');
    layoutSel.className = 'mini-select';
    for (const opt of [
      ['folders', 'By Folder'],
      ['flat', 'Flat (all at root)'],
      ['viewport', 'By Viewport']
    ] as const) {
      const o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      if (opt[0] === this.cb.getExportLayout()) o.selected = true;
      layoutSel.appendChild(o);
    }
    layoutSel.addEventListener('change', () => {
      this.cb.setExportLayout(layoutSel.value as ZipExportLayout);
    });
    layoutWrap.append(layoutLbl, layoutSel);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'primary-btn';
    saveBtn.textContent = 'Save Project Details';

    row.append(layoutWrap, saveBtn);
    form.append(titleLabel, descLabel, row);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await this.cb.onSaveProjectMeta(titleInput.value.trim(), descInput.value.trim());
      this.cb.showToast('Project details saved.');
    });

    projCard.append(projHeader, form);

    // Summary stats bar
    const summaryRow = document.createElement('div');
    summaryRow.className = 'stats-strip';
    const activeAssets = allAssets.filter((a) => a.sessionId === session.id);
    const activeUniqueTags = stats.filter((s) => s.activeSessionCount > 0).length;
    summaryRow.append(
      this.makeStatBox('Projects', String(sessions.length)),
      this.makeStatBox('Total Captures', String(allAssets.length)),
      this.makeStatBox('In Current Project', String(activeAssets.length)),
      this.makeStatBox('Unique Tags (Project / All)', `${activeUniqueTags} / ${stats.length}`)
    );

    // Tag Usage Analytics Card
    const tagCard = document.createElement('section');
    tagCard.className = 'panel-card';
    const tagHead = document.createElement('div');
    tagHead.className = 'row-between';
    const tagTitle = document.createElement('h2');
    tagTitle.textContent = 'Tag Usage Across Projects';
    const clearTagBtn = document.createElement('button');
    clearTagBtn.type = 'button';
    clearTagBtn.className = 'mini-btn';
    clearTagBtn.textContent = 'Clear selection';
    clearTagBtn.hidden = !this.selectedTag;
    clearTagBtn.addEventListener('click', () => {
      this.selectedTag = null;
      void this.render();
    });
    tagHead.append(tagTitle, clearTagBtn);
    tagCard.appendChild(tagHead);

    if (stats.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent =
        'No tags yet. Add tags to any screenshot or recording in the Annotate or Video view to track metadata across projects.';
      tagCard.appendChild(empty);
    } else {
      const maxTotal = Math.max(1, stats[0].totalCount);
      const table = document.createElement('div');
      table.className = 'tag-analytics-list';

      for (const stat of stats) {
        table.appendChild(this.renderTagRow(stat, maxTotal));
      }
      tagCard.appendChild(table);
    }

    wrap.append(projCard, summaryRow, tagCard);

    // Cross-session matching captures section
    if (this.selectedTag) {
      const matchesCard = document.createElement('section');
      matchesCard.className = 'panel-card';
      const mh = document.createElement('div');
      mh.className = 'row-between';
      const mt = document.createElement('h2');
      mt.textContent = `Captures tagged #${this.selectedTag}`;
      const filterTrayBtn = document.createElement('button');
      filterTrayBtn.type = 'button';
      filterTrayBtn.className = 'ghost-btn';
      filterTrayBtn.textContent = 'Filter Tray by Tag';
      filterTrayBtn.addEventListener('click', () => {
        if (this.selectedTag) this.cb.onFilterTrayByTag(this.selectedTag);
      });
      mh.append(mt, filterTrayBtn);
      matchesCard.appendChild(mh);

      const sessionMap = new Map(sessions.map((s) => [s.id, s]));
      const matching = allAssets.filter((a) => normalizeTags(a.tags ?? []).includes(this.selectedTag!));

      const grid = document.createElement('div');
      grid.className = 'tag-match-grid';
      for (const asset of matching) {
        grid.appendChild(await this.renderAssetMatchCard(asset, sessionMap.get(asset.sessionId)));
      }
      matchesCard.appendChild(grid);
      wrap.appendChild(matchesCard);
    }

    this.container.appendChild(wrap);
  }

  private makeStatBox(label: string, value: string): HTMLElement {
    const box = document.createElement('div');
    box.className = 'stat-box';
    const val = document.createElement('div');
    val.className = 'stat-val';
    val.textContent = value;
    const lbl = document.createElement('div');
    lbl.className = 'stat-lbl';
    lbl.textContent = label;
    box.append(val, lbl);
    return box;
  }

  private renderTagRow(stat: TagUsageStat, maxTotal: number): HTMLElement {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `tag-stat-row${this.selectedTag === stat.tag ? ' active' : ''}`;

    const name = document.createElement('span');
    name.className = 'tag-chip';
    name.textContent = `#${stat.tag}`;

    const barWrap = document.createElement('span');
    barWrap.className = 'tag-bar-track';
    const bar = document.createElement('span');
    bar.className = 'tag-bar-fill';
    bar.style.width = `${Math.max(6, Math.round((stat.totalCount / maxTotal) * 100))}%`;
    barWrap.appendChild(bar);

    const counts = document.createElement('span');
    counts.className = 'tag-stat-counts';
    counts.textContent = `${stat.totalCount} total · ${stat.activeSessionCount} here · ${stat.sessionCount} project${stat.sessionCount === 1 ? '' : 's'}`;

    const breakdown = document.createElement('span');
    breakdown.className = 'tag-stat-breakdown';
    breakdown.textContent = stat.sessions
      .slice(0, 3)
      .map((s) => `${s.sessionName} (${s.count})`)
      .join(', ');

    row.append(name, barWrap, counts, breakdown);
    row.addEventListener('click', () => {
      this.selectedTag = this.selectedTag === stat.tag ? null : stat.tag;
      void this.render();
    });
    return row;
  }

  private async renderAssetMatchCard(asset: CaptureAsset, owner?: CaptureSession): Promise<HTMLElement> {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'match-card';

    if (asset.kind === 'video') {
      const vt = document.createElement('div');
      vt.className = 'tray-thumb-video';
      vt.textContent = `▶ Video ${asset.durationSec ? `${Math.round(asset.durationSec)}s` : ''}`;
      card.appendChild(vt);
    } else {
      const blob = await getBlob(asset.blobKey);
      if (blob) {
        const url = URL.createObjectURL(blob);
        this.thumbUrls.push(url);
        const img = document.createElement('img');
        img.src = url;
        img.alt = asset.name;
        img.className = 'match-thumb';
        card.appendChild(img);
      }
    }

    const title = document.createElement('div');
    title.className = 'match-title';
    title.textContent = asset.name;

    const meta = document.createElement('div');
    meta.className = 'muted small';
    meta.textContent = `${owner?.name ?? 'Project'} · ${asset.metadata.viewportWidth}×${asset.metadata.viewportHeight}`;

    card.append(title, meta);
    card.addEventListener('click', () => {
      void this.cb.onOpenAsset(asset.sessionId, asset.id);
    });
    return card;
  }
}
