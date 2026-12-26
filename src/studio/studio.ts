import { ext } from '../shared/browser-api';
import {
  createSession,
  deleteAsset,
  deleteSession,
  ensureFolder,
  estimateStorage,
  getBlob,
  getOrCreateActiveSession,
  getSessionAssets,
  listSessions,
  saveAssetWithBlob,
  updateAsset,
  updateSession
} from '../shared/db';
import { buildCaptureFilename, FILENAME_TOKENS, previewFilename } from '../shared/filename';
import type { ExtensionMessage } from '../shared/messages';
import { sendNativeCommand, type NativePingData } from '../shared/native-bridge';
import { DEFAULT_RECORDING_PRESETS } from '../shared/presets';
import { loadSettings, saveSettings, setActiveSessionId } from '../shared/settings';
import { filterAssets, normalizeTags, parseTagInput } from '../shared/tags';
import {
  createId,
  type CalloutAnnotation,
  type CaptureAsset,
  type CaptureSession,
  type ExtensionSettings,
  type FeedbackType,
  type ReportFormatTarget,
  type ReportSeverity,
  type StampConfig,
  type StampCorner,
  type StampFontSize,
  type StampTheme,
  type ToolType,
  type VideoNoteCategory,
  type ZipExportLayout
} from '../shared/types';
import { CanvasEngine } from './canvas-engine';
import {
  copyAnnotatedPng,
  downloadAnnotatedPng,
  downloadComparisonSheet,
  exportSessionZip,
  triggerDownload
} from './exporter';
import { ProjectsViewController } from './projects-view';
import { QaViewController } from './qa-view';
import { StudioRecorder } from './recorder';
import { collectCalloutSteps, formatTimeSec, generateReportMarkdown } from './report-formatter';
import { SitemapViewController } from './sitemap-view';
import { announceStatus, initAccessibleToolbar } from './toolbar';

// DOM references
const modeAnnotBtn = document.getElementById('btn-mode-annotator') as HTMLButtonElement;
const modeRecordBtn = document.getElementById('btn-mode-recorder') as HTMLButtonElement;
const modeProjectsBtn = document.getElementById('btn-mode-projects') as HTMLButtonElement;
const modeSitemapBtn = document.getElementById('btn-mode-sitemap') as HTMLButtonElement;
const modeQaBtn = document.getElementById('btn-mode-qa') as HTMLButtonElement;
const compareBtn = document.getElementById('btn-compare-sheet') as HTMLButtonElement;
const companionAppBtn = document.getElementById('btn-companion-app') as HTMLButtonElement;
const openSettingsBtn = document.getElementById('btn-open-settings') as HTMLButtonElement;

const sessionSelect = document.getElementById('studio-session-select') as HTMLSelectElement;
const sessionDescEl = document.getElementById('studio-session-desc') as HTMLParagraphElement;
const editSessionBtn = document.getElementById('btn-studio-edit-session') as HTMLButtonElement;
const newSessionBtn = document.getElementById('btn-studio-new-session') as HTMLButtonElement;
const deleteSessionBtn = document.getElementById('btn-studio-delete-session') as HTMLButtonElement;
const addFolderBtn = document.getElementById('btn-add-folder') as HTMLButtonElement;
const traySearchInput = document.getElementById('tray-search') as HTMLInputElement;
const trayFolderFilter = document.getElementById('tray-folder-filter') as HTMLSelectElement;
const trayTagFilter = document.getElementById('tray-tag-filter') as HTMLSelectElement;
const trayCountEl = document.getElementById('tray-count') as HTMLSpanElement;
const trayListEl = document.getElementById('tray-list') as HTMLDivElement;
const importInput = document.getElementById('input-import-image') as HTMLInputElement;
const storageMeterEl = document.getElementById('storage-meter') as HTMLSpanElement;

const viewAnnotator = document.getElementById('view-annotator') as HTMLDivElement;
const viewRecorder = document.getElementById('view-recorder') as HTMLDivElement;
const viewVideo = document.getElementById('view-video') as HTMLDivElement;
const viewProjects = document.getElementById('view-projects') as HTMLDivElement;
const viewSitemap = document.getElementById('view-sitemap') as HTMLDivElement;
const viewQa = document.getElementById('view-qa') as HTMLDivElement;

const perAssetFolderSelect = document.getElementById('per-asset-folder') as HTMLSelectElement;
const perAssetTagsInput = document.getElementById('per-asset-tags') as HTMLInputElement;
const zipLayoutSelect = document.getElementById('zip-layout-select') as HTMLSelectElement;

const toolbarEl = document.getElementById('annot-toolbar') as HTMLDivElement;
const undoBtn = document.getElementById('btn-undo') as HTMLButtonElement;
const redoBtn = document.getElementById('btn-redo') as HTMLButtonElement;
const deleteSelBtn = document.getElementById('btn-delete-selected') as HTMLButtonElement;
const clearBtn = document.getElementById('btn-clear-annotations') as HTMLButtonElement;

const perAssetStampSelect = document.getElementById('per-asset-stamp') as HTMLSelectElement;
const resetCropBtn = document.getElementById('btn-reset-crop') as HTMLButtonElement;
const zoomOutBtn = document.getElementById('btn-zoom-out') as HTMLButtonElement;
const zoomInBtn = document.getElementById('btn-zoom-in') as HTMLButtonElement;
const zoomFitBtn = document.getElementById('btn-zoom-fit') as HTMLButtonElement;
const zoomReadout = document.getElementById('zoom-readout') as HTMLSpanElement;

const canvasStage = document.getElementById('canvas-stage') as HTMLDivElement;
const editorCanvas = document.getElementById('editor-canvas') as HTMLCanvasElement;
const emptyState = document.getElementById('empty-state') as HTMLDivElement;
const calloutLegend = document.getElementById('callout-legend') as HTMLDivElement;

const exportSizeSelect = document.getElementById('export-size-select') as HTMLSelectElement;
const copyPngBtn = document.getElementById('btn-copy-png') as HTMLButtonElement;
const downloadPngBtn = document.getElementById('btn-download-png') as HTMLButtonElement;

// Recorder & video DOM
const recTargetTabSel = document.getElementById('rec-target-tab') as HTMLSelectElement;
const recOutputPresetSel = document.getElementById('rec-output-preset') as HTMLSelectElement;
const recIncludeMic = document.getElementById('rec-include-mic') as HTMLInputElement;
const recLiveAnnotator = document.getElementById('rec-live-annotator') as HTMLInputElement;
const recResizeBtn = document.getElementById('btn-rec-resize-tab') as HTMLButtonElement;
const recStartBtn = document.getElementById('btn-rec-start') as HTMLButtonElement;
const recPauseBtn = document.getElementById('btn-rec-pause') as HTMLButtonElement;
const recStopBtn = document.getElementById('btn-rec-stop') as HTMLButtonElement;
const recTimer = document.getElementById('rec-timer') as HTMLSpanElement;
const recError = document.getElementById('rec-error') as HTMLDivElement;

const videoPlayer = document.getElementById('video-player') as HTMLVideoElement;
const videoTimeReadout = document.getElementById('video-time-readout') as HTMLSpanElement;
const grabFrameBtn = document.getElementById('btn-grab-frame') as HTMLButtonElement;
const trimInBtn = document.getElementById('btn-set-trim-in') as HTMLButtonElement;
const trimOutBtn = document.getElementById('btn-set-trim-out') as HTMLButtonElement;
const trimReadout = document.getElementById('trim-readout') as HTMLSpanElement;
const downloadVideoBtn = document.getElementById('btn-download-video') as HTMLButtonElement;
const videoNoteForm = document.getElementById('video-note-form') as HTMLFormElement;
const videoNoteCat = document.getElementById('video-note-cat') as HTMLSelectElement;
const videoNoteText = document.getElementById('video-note-text') as HTMLInputElement;
const videoNotesList = document.getElementById('video-notes-list') as HTMLUListElement;

// Report DOM
const rptDefectBtn = document.getElementById('btn-report-defect') as HTMLButtonElement;
const rptGuidanceBtn = document.getElementById('btn-report-guidance') as HTMLButtonElement;
const rptTitle = document.getElementById('rpt-title') as HTMLInputElement;
const fieldSeverity = document.getElementById('field-severity') as HTMLLabelElement;
const rptSeverity = document.getElementById('rpt-severity') as HTMLSelectElement;
const fieldFeedbackType = document.getElementById('field-feedback-type') as HTMLLabelElement;
const rptFeedbackType = document.getElementById('rpt-feedback-type') as HTMLSelectElement;
const rptComponent = document.getElementById('rpt-component') as HTMLInputElement;
const lblSummary = document.getElementById('lbl-summary') as HTMLSpanElement;
const rptSummary = document.getElementById('rpt-summary') as HTMLTextAreaElement;
const lblSteps = document.getElementById('lbl-steps') as HTMLSpanElement;
const rptSteps = document.getElementById('rpt-steps') as HTMLTextAreaElement;
const syncCalloutsBtn = document.getElementById('btn-sync-callouts') as HTMLButtonElement;
const defectOnlyFields = document.getElementById('defect-only-fields') as HTMLDivElement;
const rptExpected = document.getElementById('rpt-expected') as HTMLTextAreaElement;
const rptActual = document.getElementById('rpt-actual') as HTMLTextAreaElement;
const fieldNextSteps = document.getElementById('field-next-steps') as HTMLLabelElement;
const rptNextSteps = document.getElementById('rpt-next-steps') as HTMLTextAreaElement;
const rptFormat = document.getElementById('rpt-format') as HTMLSelectElement;
const rptPreview = document.getElementById('rpt-preview') as HTMLPreElement;
const copyReportBtn = document.getElementById('btn-copy-report') as HTMLButtonElement;
const exportZipBtn = document.getElementById('btn-export-zip') as HTMLButtonElement;

// Modals & status
const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement;
const textDialog = document.getElementById('text-dialog') as HTMLDialogElement;
const textDialogTitle = document.getElementById('text-dialog-title') as HTMLHeadingElement;
const textDialogInput = document.getElementById('text-dialog-input') as HTMLInputElement;
const projectDialog = document.getElementById('project-dialog') as HTMLDialogElement;
const projectDialogTitle = document.getElementById('project-dialog-title') as HTMLHeadingElement;
const projectDialogName = document.getElementById('project-dialog-name') as HTMLInputElement;
const projectDialogDesc = document.getElementById('project-dialog-desc') as HTMLTextAreaElement;
const srStatus = document.getElementById('sr-status') as HTMLParagraphElement;
const toastRegion = document.getElementById('toast-region') as HTMLDivElement;

// State
let settings: ExtensionSettings;
let session: CaptureSession;
let assets: CaptureAsset[] = [];
let activeAsset: CaptureAsset | null = null;
let activeImage: HTMLImageElement | null = null;
let activeVideoUrl: string | null = null;
const thumbUrls = new Map<string, string>();
let engine: CanvasEngine;
const recorder = new StudioRecorder();
let reportSaveTimer: number | null = null;
let zipExportLayout: ZipExportLayout = 'folders';
let projectsView: ProjectsViewController;
let sitemapView: SitemapViewController;
let qaView: QaViewController;
let pendingQaCaptureTarget: { guideId: string; itemId: string } | null = null;

function showToast(message: string, isError = false): void {
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' error' : ''}`;
  toast.setAttribute('popover', 'manual');

  const span = document.createElement('span');
  span.textContent = message;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => {
    toast.remove();
  });

  toast.append(span, closeBtn);
  toastRegion.appendChild(toast);
  announceStatus(srStatus, message);
  window.setTimeout(() => toast.remove(), isError ? 5200 : 2800);
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image.'));
    };
    img.src = url;
  });
}

function promptTextModal(title: string, initial: string, cb: (value: string | null) => void): void {
  textDialogTitle.textContent = title;
  textDialogInput.value = initial;
  const onClose = () => {
    textDialog.removeEventListener('close', onClose);
    if (textDialog.returnValue === 'ok') {
      cb(textDialogInput.value);
    } else {
      cb(null);
    }
  };
  textDialog.addEventListener('close', onClose);
  textDialog.showModal();
  textDialogInput.focus();
  textDialogInput.select();
}

function promptProjectModal(
  heading: string,
  initialName: string,
  initialDesc: string,
  cb: (result: { name: string; description: string } | null) => void
): void {
  projectDialogTitle.textContent = heading;
  projectDialogName.value = initialName;
  projectDialogDesc.value = initialDesc;
  const onClose = () => {
    projectDialog.removeEventListener('close', onClose);
    if (projectDialog.returnValue === 'ok' && projectDialogName.value.trim()) {
      cb({ name: projectDialogName.value.trim(), description: projectDialogDesc.value.trim() });
    } else {
      cb(null);
    }
  };
  projectDialog.addEventListener('close', onClose);
  projectDialog.showModal();
  projectDialogName.focus();
  projectDialogName.select();
}

function switchView(view: 'annotator' | 'recorder' | 'video' | 'projects' | 'sitemap' | 'qa'): void {
  viewAnnotator.hidden = view !== 'annotator';
  viewRecorder.hidden = view !== 'recorder';
  viewVideo.hidden = view !== 'video';
  viewProjects.hidden = view !== 'projects';
  viewSitemap.hidden = view !== 'sitemap';
  viewQa.hidden = view !== 'qa';
  modeAnnotBtn.setAttribute('aria-pressed', String(view === 'annotator' || view === 'video'));
  modeRecordBtn.setAttribute('aria-pressed', String(view === 'recorder'));
  modeProjectsBtn.setAttribute('aria-pressed', String(view === 'projects'));
  modeSitemapBtn.setAttribute('aria-pressed', String(view === 'sitemap'));
  modeQaBtn.setAttribute('aria-pressed', String(view === 'qa'));
}

function syncSessionMetaDisplay(): void {
  const desc = session.description?.trim() ?? '';
  sessionDescEl.textContent = desc;
  sessionDescEl.hidden = !desc;
}

function populateFolderAndTagControls(): void {
  const folders = session.folders ?? [];

  const prevFilterFolder = trayFolderFilter.value || 'all';
  trayFolderFilter.replaceChildren();
  trayFolderFilter.appendChild(new Option('All folders', 'all'));
  trayFolderFilter.appendChild(new Option('Ungrouped', 'ungrouped'));
  for (const f of folders) {
    trayFolderFilter.appendChild(new Option(f.name, f.id));
  }
  if (Array.from(trayFolderFilter.options).some((o) => o.value === prevFilterFolder)) {
    trayFolderFilter.value = prevFilterFolder;
  }

  perAssetFolderSelect.replaceChildren();
  perAssetFolderSelect.appendChild(new Option('Ungrouped', ''));
  for (const f of folders) {
    perAssetFolderSelect.appendChild(new Option(f.name, f.id));
  }
  perAssetFolderSelect.value = activeAsset?.folderId ?? '';
  perAssetTagsInput.value = (activeAsset?.tags ?? []).join(', ');
  perAssetFolderSelect.disabled = !activeAsset;
  perAssetTagsInput.disabled = !activeAsset;

  const prevTag = trayTagFilter.value || '';
  const allTags = Array.from(new Set(assets.flatMap((a) => normalizeTags(a.tags ?? [])))).sort();
  trayTagFilter.replaceChildren();
  trayTagFilter.appendChild(new Option('All tags', ''));
  for (const t of allTags) {
    trayTagFilter.appendChild(new Option(`#${t}`, t));
  }
  if (Array.from(trayTagFilter.options).some((o) => o.value === prevTag)) {
    trayTagFilter.value = prevTag;
  }
}

function renderCalloutLegend(): void {
  if (!activeAsset || activeAsset.kind !== 'image') {
    calloutLegend.hidden = true;
    return;
  }
  const callouts = activeAsset.annotations
    .filter((a): a is CalloutAnnotation => a.type === 'callout')
    .sort((a, b) => a.number - b.number);
  if (callouts.length === 0) {
    calloutLegend.hidden = true;
    return;
  }
  calloutLegend.hidden = false;
  calloutLegend.replaceChildren();
  for (const c of callouts) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'callout-chip';
    chip.style.border = '1px solid var(--border)';
    chip.style.cursor = 'pointer';
    const numSpan = document.createElement('span');
    numSpan.className = 'callout-num';
    numSpan.style.background = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(c.color)
      ? c.color
      : '#e11d48';
    numSpan.textContent = String(c.number);
    const noteSpan = document.createElement('span');
    noteSpan.textContent = c.note || 'Click to add note…';
    chip.append(numSpan, noteSpan);
    chip.addEventListener('click', () => {
      promptTextModal(`Callout #${c.number} note`, c.note, (val) => {
        if (val !== null) {
          engine.updateCalloutNote(c.id, val);
        }
      });
    });
    calloutLegend.appendChild(chip);
  }
}

function syncPerAssetStampSelect(): void {
  if (!activeAsset?.stampOverride) {
    perAssetStampSelect.value = 'default';
    return;
  }
  const o = activeAsset.stampOverride;
  if (o.enabled === false) {
    perAssetStampSelect.value = 'off';
  } else if (o.placement === 'outside-bar') {
    perAssetStampSelect.value = o.corner?.startsWith('top') ? 'bar-top' : 'bar-bottom';
  } else if (o.corner) {
    perAssetStampSelect.value = o.corner;
  } else {
    perAssetStampSelect.value = 'default';
  }
}

function renderVideoNotes(): void {
  videoNotesList.replaceChildren();
  if (!activeAsset || activeAsset.kind !== 'video') return;
  const notes = [...(activeAsset.videoNotes ?? [])].sort((a, b) => a.timeSec - b.timeSec);
  for (const n of notes) {
    const li = document.createElement('li');
    li.className = 'note-item';
    const timeBtn = document.createElement('button');
    timeBtn.type = 'button';
    timeBtn.className = 'note-time-btn';
    timeBtn.textContent = formatTimeSec(n.timeSec);
    timeBtn.addEventListener('click', () => {
      videoPlayer.currentTime = n.timeSec;
    });
    const cat = document.createElement('span');
    cat.className = 'muted small';
    cat.textContent = `[${n.category}]`;
    const txt = document.createElement('span');
    txt.style.flex = '1';
    txt.textContent = n.text;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini-btn danger-text';
    del.textContent = '×';
    del.setAttribute('aria-label', 'Delete note');
    del.addEventListener('click', async () => {
      if (!activeAsset) return;
      activeAsset = {
        ...activeAsset,
        videoNotes: (activeAsset.videoNotes ?? []).filter((x) => x.id !== n.id)
      };
      await updateAsset(activeAsset);
      renderVideoNotes();
      updateReportPreview();
    });
    li.append(timeBtn, cat, txt, del);
    videoNotesList.appendChild(li);
  }

  if (activeAsset.trim) {
    trimReadout.textContent = `Trim: ${formatTimeSec(activeAsset.trim.startSec)} – ${formatTimeSec(activeAsset.trim.endSec)}`;
  } else {
    trimReadout.textContent = '';
  }
}

async function selectAsset(assetId: string | null): Promise<void> {
  if (activeVideoUrl) {
    URL.revokeObjectURL(activeVideoUrl);
    activeVideoUrl = null;
  }

  activeAsset = assetId ? assets.find((a) => a.id === assetId) ?? null : null;
  activeImage = null;

  document.querySelectorAll('.tray-item').forEach((el) => {
    el.classList.toggle('active', (el as HTMLElement).dataset.id === activeAsset?.id);
  });

  if (!activeAsset) {
    switchView('annotator');
    emptyState.hidden = false;
    editorCanvas.style.display = 'none';
    resetCropBtn.hidden = true;
    engine.loadAsset(null, null);
    renderCalloutLegend();
    return;
  }

  const blob = await getBlob(activeAsset.blobKey);
  if (!blob) {
    showToast('Could not load capture media from local storage.', true);
    return;
  }

  if (activeAsset.kind === 'video') {
    switchView('video');
    activeVideoUrl = URL.createObjectURL(blob);
    videoPlayer.src = activeVideoUrl;
    renderVideoNotes();
  } else {
    switchView('annotator');
    emptyState.hidden = true;
    editorCanvas.style.display = 'block';
    activeImage = await loadImage(blob);
    engine.loadAsset(activeAsset, activeImage);
    syncPerAssetStampSelect();
    resetCropBtn.hidden = !activeAsset.crop;
    zoomReadout.textContent = `${Math.round(engine.getZoom() * 100)}%`;
    renderCalloutLegend();
  }
  populateFolderAndTagControls();
}

async function renderTrayCard(asset: CaptureAsset): Promise<HTMLElement> {
  const card = document.createElement('div');
  card.className = `tray-item${asset.id === activeAsset?.id ? ' active' : ''}`;
  card.dataset.id = asset.id;
  card.setAttribute('role', 'listitem');
  card.tabIndex = 0;

  if (asset.kind === 'video') {
    const thumb = document.createElement('div');
    thumb.className = 'tray-thumb-video';
    thumb.textContent = `▶ MP4 ${asset.durationSec ? `${Math.round(asset.durationSec)}s` : ''}`;
    card.appendChild(thumb);
  } else {
    const blob = await getBlob(asset.blobKey);
    if (blob) {
      const url = URL.createObjectURL(blob);
      thumbUrls.set(asset.id, url);
      const img = document.createElement('img');
      img.className = 'tray-thumb';
      img.src = url;
      img.alt = asset.name;
      card.appendChild(img);
    }
  }

  const metaRow = document.createElement('div');
  metaRow.className = 'tray-meta';
  const nameEl = document.createElement('span');
  nameEl.className = 'tray-name';
  nameEl.textContent = asset.name;
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'mini-btn danger-text';
  delBtn.textContent = '×';
  delBtn.setAttribute('aria-label', `Delete ${asset.name}`);
  delBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await deleteAsset(asset.id);
    assets = await getSessionAssets(session.id);
    if (activeAsset?.id === asset.id) {
      activeAsset = assets[0] ?? null;
    }
    await renderTray();
    await selectAsset(activeAsset?.id ?? null);
    updateReportPreview();
    await updateStorageMeter();
  });
  metaRow.append(nameEl, delBtn);

  const badges = document.createElement('div');
  badges.className = 'tray-badges';
  const vpText = `${asset.metadata.viewportWidth}×${asset.metadata.viewportHeight}${asset.metadata.clampedByScreen ? '!' : ''}`;
  const annText =
    asset.kind === 'video'
      ? `${asset.videoNotes?.length ?? 0} notes`
      : `${asset.annotations.length} mark${asset.annotations.length === 1 ? '' : 's'}`;
  const vpSpan = document.createElement('span');
  vpSpan.textContent = vpText;
  const annSpan = document.createElement('span');
  annSpan.textContent = annText;
  badges.append(vpSpan, annSpan);

  card.append(metaRow, badges);

  const tags = normalizeTags(asset.tags ?? []);
  if (tags.length > 0) {
    const tagRow = document.createElement('div');
    tagRow.className = 'tray-tags';
    for (const t of tags.slice(0, 4)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tag-chip';
      chip.textContent = `#${t}`;
      chip.title = `Filter by #${t}`;
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        trayTagFilter.value = t;
        void renderTray();
      });
      tagRow.appendChild(chip);
    }
    card.appendChild(tagRow);
  }

  card.addEventListener('click', () => void selectAsset(asset.id));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      void selectAsset(asset.id);
    }
  });
  return card;
}

async function renderTray(): Promise<void> {
  for (const url of thumbUrls.values()) {
    URL.revokeObjectURL(url);
  }
  thumbUrls.clear();
  trayListEl.replaceChildren();
  populateFolderAndTagControls();

  const filtered = filterAssets(assets, {
    text: traySearchInput.value,
    folderId: (trayFolderFilter.value || 'all') as string,
    tag: trayTagFilter.value || undefined
  });
  trayCountEl.textContent = filtered.length === assets.length ? String(assets.length) : `${filtered.length}/${assets.length}`;

  const folders = session.folders ?? [];
  if (folders.length === 0) {
    for (const asset of filtered) {
      trayListEl.appendChild(await renderTrayCard(asset));
    }
    return;
  }

  for (const folder of folders) {
    const folderAssets = filtered.filter((a) => a.folderId === folder.id);
    if (folderAssets.length === 0 && (traySearchInput.value.trim() || trayTagFilter.value)) continue;

    const grp = document.createElement('div');
    grp.className = 'folder-group';

    const head = document.createElement('div');
    head.className = 'folder-group-head';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'folder-toggle-btn';
    toggleBtn.textContent = `${folder.collapsed ? '▸' : '▾'} 📁 ${folder.name} (${folderAssets.length})`;
    toggleBtn.addEventListener('click', async () => {
      folder.collapsed = !folder.collapsed;
      session = await updateSession(session);
      await renderTray();
    });

    const delFld = document.createElement('button');
    delFld.type = 'button';
    delFld.className = 'mini-btn danger-text';
    delFld.textContent = '×';
    delFld.title = `Remove folder "${folder.name}" (keeps captures)`;
    delFld.addEventListener('click', async () => {
      if (!confirm(`Remove folder "${folder.name}"? Captures will become ungrouped.`)) return;
      for (const a of assets.filter((x) => x.folderId === folder.id)) {
        const updated = { ...a, folderId: null };
        await updateAsset(updated);
      }
      session.folders = (session.folders ?? []).filter((f) => f.id !== folder.id);
      session = await updateSession(session);
      assets = await getSessionAssets(session.id);
      await renderTray();
      updateReportPreview();
    });

    head.append(toggleBtn, delFld);
    grp.appendChild(head);

    if (!folder.collapsed) {
      const body = document.createElement('div');
      body.className = 'folder-group-body';
      if (folderAssets.length === 0) {
        const hint = document.createElement('span');
        hint.className = 'muted small';
        hint.textContent = 'Empty folder';
        body.appendChild(hint);
      } else {
        for (const a of folderAssets) {
          body.appendChild(await renderTrayCard(a));
        }
      }
      grp.appendChild(body);
    }

    trayListEl.appendChild(grp);
  }

  const ungrouped = filtered.filter((a) => !a.folderId || !folders.some((f) => f.id === a.folderId));
  for (const asset of ungrouped) {
    trayListEl.appendChild(await renderTrayCard(asset));
  }
}

async function updateStorageMeter(): Promise<void> {
  const { usageBytes } = await estimateStorage();
  const mb = (usageBytes / (1024 * 1024)).toFixed(1);
  storageMeterEl.textContent = `Local storage used: ${mb} MB`;
}

function renderReportForm(): void {
  const r = session.report;
  const isDefect = r.mode === 'defect';
  rptDefectBtn.setAttribute('aria-pressed', String(isDefect));
  rptGuidanceBtn.setAttribute('aria-pressed', String(!isDefect));
  fieldSeverity.hidden = !isDefect;
  fieldFeedbackType.hidden = isDefect;
  defectOnlyFields.hidden = !isDefect;
  fieldNextSteps.hidden = isDefect;
  lblSummary.textContent = isDefect ? 'Summary' : 'Context & Summary';
  lblSteps.textContent = isDefect
    ? 'Steps to Reproduce (one per line)'
    : 'Walkthrough Notes (one per line)';

  rptTitle.value = r.title;
  rptSeverity.value = r.severity;
  rptFeedbackType.value = r.feedbackType;
  rptComponent.value = r.component;
  rptSummary.value = r.summary;
  rptSteps.value = r.steps.join('\n');
  rptExpected.value = r.expected;
  rptActual.value = r.actual;
  rptNextSteps.value = r.nextSteps;
  rptFormat.value = r.formatTarget;
  updateReportPreview();
}

function updateReportPreview(): void {
  const filenameMap: Record<string, string> = {};
  assets.forEach((a, i) => {
    const extName = a.kind === 'video' ? (a.mimeType.includes('webm') ? 'webm' : 'mp4') : 'png';
    filenameMap[a.id] = buildCaptureFilename(a, session, settings.filename, extName, { index: i + 1 });
  });
  rptPreview.textContent = generateReportMarkdown(session, assets, filenameMap);
}

function scheduleSaveReport(): void {
  updateReportPreview();
  if (reportSaveTimer) window.clearTimeout(reportSaveTimer);
  reportSaveTimer = window.setTimeout(async () => {
    session = await updateSession(session);
  }, 250);
}

function populateExportPresets(): void {
  exportSizeSelect.replaceChildren();
  for (const p of settings.exportPresets) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    exportSizeSelect.appendChild(opt);
  }
}

async function populateRecorderTabs(preferredTabId?: number, preferredPresetId?: string): Promise<void> {
  const tabs = await ext.tabs.query({});
  const studioBase = ext.runtime.getURL('studio.html');
  recTargetTabSel.replaceChildren();
  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = 'No specific tab (pick in Safari dialog)';
  recTargetTabSel.appendChild(noneOpt);

  for (const tab of tabs) {
    if (!tab.id || tab.url?.startsWith(studioBase)) continue;
    const opt = document.createElement('option');
    opt.value = String(tab.id);
    opt.textContent = `${tab.title || 'Tab'} — ${tab.url?.slice(0, 48) || ''}`;
    opt.dataset.title = tab.title || '';
    opt.dataset.url = tab.url || '';
    if (tab.id === preferredTabId) opt.selected = true;
    recTargetTabSel.appendChild(opt);
  }

  recOutputPresetSel.replaceChildren();
  for (const rp of DEFAULT_RECORDING_PRESETS) {
    const opt = document.createElement('option');
    opt.value = rp.id;
    opt.textContent = rp.name;
    if (rp.id === preferredPresetId) opt.selected = true;
    recOutputPresetSel.appendChild(opt);
  }
}

async function refreshSessionDropdown(): Promise<void> {
  const all = await listSessions();
  sessionSelect.replaceChildren();
  for (const s of all) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    if (s.id === session.id) opt.selected = true;
    sessionSelect.appendChild(opt);
  }
}

// Settings modal wiring
function openSettingsModal(): void {
  const s = settings.stamp;
  const f = settings.filename;

  (document.getElementById('set-stamp-enabled') as HTMLInputElement).checked = s.enabled;
  (document.getElementById('set-stamp-title') as HTMLInputElement).checked = s.showTitle;
  (document.getElementById('set-stamp-url') as HTMLInputElement).checked = s.showUrl;
  (document.getElementById('set-stamp-strip-query') as HTMLInputElement).checked = s.stripQueryParams;
  (document.getElementById('set-stamp-viewport') as HTMLInputElement).checked = s.showViewport;
  (document.getElementById('set-stamp-time') as HTMLInputElement).checked = s.showTimestamp;
  (document.getElementById('set-stamp-corner') as HTMLSelectElement).value = s.corner;
  (document.getElementById('set-stamp-placement') as HTMLSelectElement).value = s.placement;
  (document.getElementById('set-stamp-theme') as HTMLSelectElement).value = s.theme;
  (document.getElementById('set-stamp-fontsize') as HTMLSelectElement).value = s.fontSize;

  (document.getElementById('set-fn-title') as HTMLInputElement).checked = f.includeTitle;
  (document.getElementById('set-fn-size') as HTMLInputElement).checked = f.includeSize;
  (document.getElementById('set-fn-preset') as HTMLInputElement).checked = f.includePreset;
  (document.getElementById('set-fn-timestamp') as HTMLInputElement).checked = f.includeTimestamp;
  (document.getElementById('set-fn-strip-query') as HTMLInputElement).checked = f.stripQueryParams;
  (document.getElementById('set-fn-url') as HTMLSelectElement).value = f.includeUrl;
  (document.getElementById('set-fn-sep') as HTMLSelectElement).value = f.separator;
  (document.getElementById('set-fn-maxlen') as HTMLInputElement).value = String(f.maxBaseLength);
  (document.getElementById('set-fn-custom-toggle') as HTMLInputElement).checked = f.useCustomPattern;
  (document.getElementById('set-fn-pattern') as HTMLInputElement).value = f.customPattern;
  (document.getElementById('custom-pattern-wrap') as HTMLDivElement).hidden = !f.useCustomPattern;

  renderTokenChips();
  renderViewportPresetEditor();
  updateFilenamePreviewInModal();
  settingsDialog.showModal();
}

function readDraftFilenameConfig() {
  return {
    includeTitle: (document.getElementById('set-fn-title') as HTMLInputElement).checked,
    includeSize: (document.getElementById('set-fn-size') as HTMLInputElement).checked,
    includePreset: (document.getElementById('set-fn-preset') as HTMLInputElement).checked,
    includeTimestamp: (document.getElementById('set-fn-timestamp') as HTMLInputElement).checked,
    stripQueryParams: (document.getElementById('set-fn-strip-query') as HTMLInputElement).checked,
    includeUrl: (document.getElementById('set-fn-url') as HTMLSelectElement).value as 'none' | 'host' | 'host-path',
    separator: (document.getElementById('set-fn-sep') as HTMLSelectElement).value as '-' | '_',
    maxBaseLength: Math.max(20, Math.min(180, Number((document.getElementById('set-fn-maxlen') as HTMLInputElement).value) || 160)),
    useCustomPattern: (document.getElementById('set-fn-custom-toggle') as HTMLInputElement).checked,
    customPattern: (document.getElementById('set-fn-pattern') as HTMLInputElement).value
  };
}

function updateFilenamePreviewInModal(): void {
  const el = document.getElementById('set-fn-preview') as HTMLElement;
  el.textContent = previewFilename(readDraftFilenameConfig());
}

function renderTokenChips(): void {
  const wrap = document.getElementById('token-chips') as HTMLDivElement;
  const input = document.getElementById('set-fn-pattern') as HTMLInputElement;
  wrap.replaceChildren();
  for (const token of FILENAME_TOKENS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'token-chip';
    btn.textContent = token;
    btn.addEventListener('click', () => {
      input.value = `${input.value}${input.value && !input.value.endsWith('_') && !input.value.endsWith('-') ? '_' : ''}${token}`;
      updateFilenamePreviewInModal();
    });
    wrap.appendChild(btn);
  }
}

function renderViewportPresetEditor(): void {
  const list = document.getElementById('set-viewport-list') as HTMLDivElement;
  list.replaceChildren();
  settings.viewportPresets.forEach((p, idx) => {
    const pill = document.createElement('span');
    pill.className = 'preset-pill';
    pill.textContent = `${p.name} (${p.width}×${p.height})`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.setAttribute('aria-label', `Remove ${p.name}`);
    rm.addEventListener('click', () => {
      if (settings.viewportPresets.length <= 1) return;
      settings.viewportPresets.splice(idx, 1);
      renderViewportPresetEditor();
    });
    pill.appendChild(rm);
    list.appendChild(pill);
  });
}

async function importImageFile(file: File): Promise<void> {
  const img = await loadImage(file);
  const id = createId('asset');
  const asset: CaptureAsset = {
    id,
    sessionId: session.id,
    kind: 'image',
    name: file.name.replace(/\.[^.]+$/, '') || 'Imported Image',
    mimeType: file.type || 'image/png',
    width: img.naturalWidth,
    height: img.naturalHeight,
    blobKey: `blob_${id}`,
    annotations: [],
    metadata: {
      url: '',
      title: file.name.replace(/\.[^.]+$/, '') || 'Imported Image',
      capturedAt: new Date().toISOString(),
      viewportWidth: img.naturalWidth,
      viewportHeight: img.naturalHeight,
      dpr: 1,
      userAgent: navigator.userAgent,
      mode: 'imported'
    },
    createdAt: Date.now()
  };
  await saveAssetWithBlob(asset, file);
  assets = await getSessionAssets(session.id);
  await renderTray();
  await selectAsset(asset.id);
  updateReportPreview();
  await updateStorageMeter();
  showToast('Image imported into session.');
}

async function initNativeCompanionBridge(): Promise<void> {
  const res = await sendNativeCommand<NativePingData>({ action: 'ping', id: createId() });
  if (!res.ok || !res.data) {
    companionAppBtn.hidden = true;
    return;
  }
  companionAppBtn.hidden = false;
  companionAppBtn.title = `Native companion connected (v${res.data.version}) — click to open Defect Studio.app`;
  companionAppBtn.addEventListener('click', async () => {
    companionAppBtn.disabled = true;
    const openRes = await sendNativeCommand({ action: 'open_host_app', id: createId() });
    companionAppBtn.disabled = false;
    if (!openRes.ok) {
      showToast(openRes.error?.message ?? 'Could not open companion app.');
    }
  });
}

async function init(): Promise<void> {
  void initNativeCompanionBridge();
  settings = await loadSettings();
  const params = new URLSearchParams(window.location.search);
  const requestedSession = params.get('session');
  const requestedView = params.get('view');
  const requestedTabId = params.get('tabId') ? Number(params.get('tabId')) : undefined;
  const requestedPresetId = params.get('preset') ?? undefined;
  const openSettings = params.get('settings') === '1';

  session = await getOrCreateActiveSession(requestedSession);
  assets = await getSessionAssets(session.id);

  engine = new CanvasEngine(editorCanvas, canvasStage, settings.stamp, {
    onAssetChanged: (updated) => {
      activeAsset = updated;
      const idx = assets.findIndex((a) => a.id === updated.id);
      if (idx !== -1) assets[idx] = updated;
      resetCropBtn.hidden = !updated.crop;
      void updateAsset(updated);
      renderCalloutLegend();
      updateReportPreview();
      const tile = trayListEl.querySelector(`.tray-item[data-id="${updated.id}"] .tray-badges span:last-child`);
      if (tile) {
        tile.textContent = `${updated.annotations.length} mark${updated.annotations.length === 1 ? '' : 's'}`;
      }
    },
    onSelectionChanged: (item) => {
      deleteSelBtn.setAttribute('aria-disabled', String(!item));
    },
    onHistoryChanged: (canUndo, canRedo) => {
      undoBtn.setAttribute('aria-disabled', String(!canUndo));
      redoBtn.setAttribute('aria-disabled', String(!canRedo));
    },
    onRequestTextInput: promptTextModal
  });

  initAccessibleToolbar(toolbarEl);
  populateExportPresets();
  await refreshSessionDropdown();
  syncSessionMetaDisplay();
  renderReportForm();
  await renderTray();
  await updateStorageMeter();
  await populateRecorderTabs(requestedTabId, requestedPresetId);

  projectsView = new ProjectsViewController(viewProjects, {
    getSession: () => session,
    getExportLayout: () => zipExportLayout,
    setExportLayout: (layout) => {
      zipExportLayout = layout;
      zipLayoutSelect.value = layout;
    },
    onSaveProjectMeta: async (name, description) => {
      session = await updateSession({ ...session, name, description });
      await refreshSessionDropdown();
      syncSessionMetaDisplay();
      updateReportPreview();
      await projectsView.render();
    },
    onOpenAsset: async (sessionId, assetId) => {
      if (sessionId !== session.id) {
        await setActiveSessionId(sessionId);
        session = await getOrCreateActiveSession(sessionId);
        assets = await getSessionAssets(session.id);
        await refreshSessionDropdown();
        syncSessionMetaDisplay();
        renderReportForm();
        await renderTray();
      }
      await selectAsset(assetId);
    },
    onFilterTrayByTag: (tag) => {
      trayTagFilter.value = tag;
      void renderTray();
      switchView(activeAsset?.kind === 'video' ? 'video' : 'annotator');
    },
    showToast
  });

  sitemapView = new SitemapViewController(viewSitemap, {
    getSession: () => session,
    getAssets: () => assets,
    getSettings: () => settings,
    onOpenAsset: async (assetId) => {
      await selectAsset(assetId);
    },
    showToast
  });
  await sitemapView.init();

  const qaImportDialog = document.getElementById('qa-import-dialog') as HTMLDialogElement;
  const qaImportFile = document.getElementById('qa-import-file') as HTMLInputElement;
  const qaImportText = document.getElementById('qa-import-text') as HTMLTextAreaElement;

  qaView = new QaViewController(viewQa, {
    getSession: () => session,
    getAssets: () => assets,
    getSettings: () => settings,
    getZipLayout: () => (zipLayoutSelect.value as ZipExportLayout) || 'folders',
    onOpenAsset: async (assetId) => {
      await selectAsset(assetId);
    },
    onQuickCaptureForItem: async (guideId, itemId) => {
      pendingQaCaptureTarget = { guideId, itemId };
      try {
        await ext.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB', sessionId: session.id });
        showToast('Captured screenshot and linking to QA task…');
      } catch (err) {
        pendingQaCaptureTarget = null;
        showToast(`Quick capture failed: ${err instanceof Error ? err.message : String(err)}`, true);
      }
    },
    onOpenImportDialog: (onImport) => {
      qaImportFile.value = '';
      qaImportText.value = '';
      let chosenFilename: string | undefined;
      const onFile = async () => {
        const file = qaImportFile.files?.[0];
        if (!file) return;
        chosenFilename = file.name;
        qaImportText.value = await file.text();
      };
      qaImportFile.addEventListener('change', onFile);
      const onClose = () => {
        qaImportFile.removeEventListener('change', onFile);
        qaImportDialog.removeEventListener('close', onClose);
        if (qaImportDialog.returnValue === 'ok' && qaImportText.value.trim()) {
          void onImport(qaImportText.value, chosenFilename);
        }
      };
      qaImportDialog.addEventListener('close', onClose);
      qaImportDialog.showModal();
      qaImportText.focus();
    },
    showToast
  });
  await qaView.refresh(false);

  if (requestedView === 'recorder') {
    switchView('recorder');
  } else if (assets.length > 0) {
    await selectAsset(assets[assets.length - 1].id);
  } else {
    await selectAsset(null);
  }

  if (openSettings) {
    openSettingsModal();
  }

  // Listen for new captures & sitemap crawl progress while Studio is open
  ext.runtime.onMessage.addListener((raw) => {
    const msg = raw as ExtensionMessage;
    if (msg?.type === 'SESSION_UPDATED' && msg.sessionId === session.id) {
      void (async () => {
        session = await getOrCreateActiveSession(session.id);
        assets = await getSessionAssets(session.id);
        await renderTray();
        if (msg.assetId && pendingQaCaptureTarget) {
          const target = pendingQaCaptureTarget;
          pendingQaCaptureTarget = null;
          await qaView.linkAssetToItem(target.guideId, target.itemId, msg.assetId);
        } else if (msg.assetId && viewSitemap.hidden && viewProjects.hidden && viewQa.hidden) {
          await selectAsset(msg.assetId);
        }
        if (!viewQa.hidden) {
          await qaView.refresh(true);
        }
        updateReportPreview();
        await updateStorageMeter();
      })();
    } else if (msg?.type === 'SITEMAP_PROGRESS') {
      sitemapView.handleProgress(msg.run);
    }
  });
}

// Event bindings
modeAnnotBtn.addEventListener('click', () => {
  if (activeAsset?.kind === 'video') switchView('video');
  else switchView('annotator');
});
modeRecordBtn.addEventListener('click', async () => {
  await populateRecorderTabs();
  switchView('recorder');
});
modeProjectsBtn.addEventListener('click', async () => {
  switchView('projects');
  await projectsView.render();
});
modeSitemapBtn.addEventListener('click', async () => {
  switchView('sitemap');
  await sitemapView.reloadRuns();
});
modeQaBtn.addEventListener('click', async () => {
  switchView('qa');
  await qaView.refresh(true);
});
openSettingsBtn.addEventListener('click', openSettingsModal);

compareBtn.addEventListener('click', async () => {
  const imageAssets = assets.filter((a) => a.kind === 'image');
  if (imageAssets.length < 2) {
    showToast('Capture at least 2 screenshots to build a comparison sheet.', true);
    return;
  }
  const items: Array<{ asset: CaptureAsset; image: HTMLImageElement }> = [];
  for (const a of imageAssets) {
    const blob = await getBlob(a.blobKey);
    if (blob) items.push({ asset: a, image: await loadImage(blob) });
  }
  const fname = await downloadComparisonSheet(items, session, settings);
  showToast(`Saved comparison sheet: ${fname}`);
});

sessionSelect.addEventListener('change', async () => {
  await setActiveSessionId(sessionSelect.value);
  session = await getOrCreateActiveSession(sessionSelect.value);
  assets = await getSessionAssets(session.id);
  syncSessionMetaDisplay();
  renderReportForm();
  await renderTray();
  await selectAsset(assets[assets.length - 1]?.id ?? null);
  if (!viewProjects.hidden) await projectsView.render();
  if (!viewSitemap.hidden) await sitemapView.reloadRuns();
  if (!viewQa.hidden) await qaView.refresh(false);
});

editSessionBtn.addEventListener('click', () => {
  promptProjectModal('Edit Project', session.name, session.description ?? '', async (res) => {
    if (!res) return;
    session = await updateSession({ ...session, name: res.name, description: res.description });
    await refreshSessionDropdown();
    syncSessionMetaDisplay();
    updateReportPreview();
    if (!viewProjects.hidden) await projectsView.render();
    showToast(`Updated "${session.name}"`);
  });
});

newSessionBtn.addEventListener('click', () => {
  promptProjectModal('New Project', '', '', async (res) => {
    if (!res) return;
    session = await createSession(res.name, res.description);
    assets = [];
    await refreshSessionDropdown();
    syncSessionMetaDisplay();
    renderReportForm();
    await renderTray();
    await selectAsset(null);
    if (!viewProjects.hidden) await projectsView.render();
    if (!viewSitemap.hidden) await sitemapView.reloadRuns();
    if (!viewQa.hidden) await qaView.refresh(false);
    showToast(`Created project "${session.name}"`);
  });
});

addFolderBtn.addEventListener('click', () => {
  promptTextModal('New Export Folder', '', async (name) => {
    if (!name?.trim()) return;
    await ensureFolder(session.id, name.trim());
    session = await getOrCreateActiveSession(session.id);
    await renderTray();
    showToast(`Folder "${name.trim()}" ready.`);
  });
});

traySearchInput.addEventListener('input', () => void renderTray());
trayFolderFilter.addEventListener('change', () => void renderTray());
trayTagFilter.addEventListener('change', () => void renderTray());

perAssetFolderSelect.addEventListener('change', async () => {
  if (!activeAsset) return;
  const folderId = perAssetFolderSelect.value || null;
  activeAsset = { ...activeAsset, folderId };
  const idx = assets.findIndex((a) => a.id === activeAsset!.id);
  if (idx !== -1) assets[idx] = activeAsset;
  await updateAsset(activeAsset);
  await renderTray();
  updateReportPreview();
});

perAssetTagsInput.addEventListener('change', async () => {
  if (!activeAsset) return;
  const tags = parseTagInput(perAssetTagsInput.value);
  activeAsset = { ...activeAsset, tags };
  perAssetTagsInput.value = tags.join(', ');
  const idx = assets.findIndex((a) => a.id === activeAsset!.id);
  if (idx !== -1) assets[idx] = activeAsset;
  await updateAsset(activeAsset);
  await renderTray();
  updateReportPreview();
});

zipLayoutSelect.addEventListener('change', () => {
  zipExportLayout = zipLayoutSelect.value as ZipExportLayout;
});

deleteSessionBtn.addEventListener('click', async () => {
  if (!confirm(`Delete session "${session.name}" and all its captures?`)) return;
  await deleteSession(session.id);
  session = await getOrCreateActiveSession();
  assets = await getSessionAssets(session.id);
  await refreshSessionDropdown();
  renderReportForm();
  await renderTray();
  await selectAsset(assets[0]?.id ?? null);
  await updateStorageMeter();
});

importInput.addEventListener('change', async () => {
  const file = importInput.files?.[0];
  if (file) await importImageFile(file);
  importInput.value = '';
});

canvasStage.addEventListener('dragover', (e) => {
  e.preventDefault();
});
canvasStage.addEventListener('drop', async (e) => {
  e.preventDefault();
  const file = Array.from(e.dataTransfer?.files ?? []).find((f) => f.type.startsWith('image/'));
  if (file) await importImageFile(file);
});

// Toolbar tools & swatches
toolbarEl.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tool = btn.dataset.tool as ToolType;
    engine.setTool(tool);
    toolbarEl.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b === btn));
    });
  });
});

toolbarEl.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const color = btn.dataset.color || '#f43f5e';
    engine.setColor(color);
    toolbarEl.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b === btn));
    });
  });
});

undoBtn.addEventListener('click', () => {
  if (undoBtn.getAttribute('aria-disabled') === 'true') return;
  engine.undo();
});
redoBtn.addEventListener('click', () => {
  if (redoBtn.getAttribute('aria-disabled') === 'true') return;
  engine.redo();
});
deleteSelBtn.addEventListener('click', () => {
  if (deleteSelBtn.getAttribute('aria-disabled') === 'true') return;
  engine.deleteSelected();
});
clearBtn.addEventListener('click', () => engine.clearAll());

// Per-image stamp override
perAssetStampSelect.addEventListener('change', async () => {
  if (!activeAsset) return;
  const val = perAssetStampSelect.value;
  let override: Partial<StampConfig> | null = null;
  if (val === 'off') {
    override = { enabled: false };
  } else if (val === 'bar-top') {
    override = { enabled: true, placement: 'outside-bar', corner: 'top-left' };
  } else if (val === 'bar-bottom') {
    override = { enabled: true, placement: 'outside-bar', corner: 'bottom-left' };
  } else if (val !== 'default') {
    override = { enabled: true, placement: 'overlay', corner: val as StampCorner };
  }
  activeAsset = { ...activeAsset, stampOverride: override };
  await updateAsset(activeAsset);
  engine.refreshAsset(activeAsset);
});

resetCropBtn.addEventListener('click', () => engine.resetCrop());
zoomOutBtn.addEventListener('click', () => {
  engine.setZoom(engine.getZoom() / 1.2);
  zoomReadout.textContent = `${Math.round(engine.getZoom() * 100)}%`;
});
zoomInBtn.addEventListener('click', () => {
  engine.setZoom(engine.getZoom() * 1.2);
  zoomReadout.textContent = `${Math.round(engine.getZoom() * 100)}%`;
});
zoomFitBtn.addEventListener('click', () => {
  engine.fitToContainer();
  zoomReadout.textContent = 'Fit';
});

copyPngBtn.addEventListener('click', async () => {
  if (!activeAsset || !activeImage) return;
  try {
    await copyAnnotatedPng(activeAsset, activeImage, settings);
    showToast('Annotated PNG copied to clipboard.');
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Copy failed.', true);
  }
});

downloadPngBtn.addEventListener('click', async () => {
  if (!activeAsset || !activeImage) return;
  const preset = settings.exportPresets.find((p) => p.id === exportSizeSelect.value);
  const idx = assets.findIndex((a) => a.id === activeAsset?.id) + 1;
  const fname = await downloadAnnotatedPng(activeAsset, activeImage, session, settings, preset, idx);
  showToast(`Downloaded ${fname}`);
});

// Recorder controls
recResizeBtn.addEventListener('click', async () => {
  const tabId = Number(recTargetTabSel.value);
  const preset = DEFAULT_RECORDING_PRESETS.find((p) => p.id === recOutputPresetSel.value);
  if (!tabId || !preset?.width || !preset?.height) {
    showToast('Choose both a target tab and a fixed output size preset.', true);
    return;
  }
  await ext.runtime.sendMessage({
    type: 'RESIZE_WINDOW_FOR_RECORDING',
    tabId,
    width: preset.width,
    height: preset.height
  });
  showToast(`Resized target window to ${preset.width}×${preset.height}`);
});

recStartBtn.addEventListener('click', async () => {
  recError.hidden = true;
  const selectedOpt = recTargetTabSel.selectedOptions[0];
  const targetTabId = recTargetTabSel.value ? Number(recTargetTabSel.value) : undefined;
  try {
    await recorder.start(
      session.id,
      {
        targetTabId,
        targetTabTitle: selectedOpt?.dataset.title,
        targetTabUrl: selectedOpt?.dataset.url,
        presetId: recOutputPresetSel.value,
        includeMic: recIncludeMic.checked,
        enableLiveAnnotator: recLiveAnnotator.checked
      },
      (elapsed) => {
        const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
        const ss = String(Math.floor(elapsed % 60)).padStart(2, '0');
        recTimer.textContent = `${mm}:${ss}`;
      },
      async (asset, blob) => {
        await saveAssetWithBlob(asset, blob);
        assets = await getSessionAssets(session.id);
        await renderTray();
        await selectAsset(asset.id);
        updateReportPreview();
        await updateStorageMeter();
        showToast('Recording saved to session.');
      },
      (state) => {
        const active = state !== 'stopped';
        recStartBtn.hidden = active;
        recPauseBtn.hidden = !active;
        recStopBtn.hidden = !active;
        recTimer.hidden = !active;
        recPauseBtn.textContent = state === 'paused' ? 'Resume' : 'Pause';
      }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recError.hidden = false;
    recError.replaceChildren();
    if (
      msg.includes('NotAllowedError') ||
      msg.toLowerCase().includes('denied') ||
      msg.toLowerCase().includes('permission')
    ) {
      const heading = document.createElement('strong');
      heading.textContent = 'Screen recording permission required.';
      const appName = document.createElement('em');
      appName.textContent = 'Safari';
      const pathEl = document.createElement('strong');
      pathEl.textContent = 'System Settings → Privacy & Security → Screen & System Audio Recording';
      recError.append(
        heading,
        document.createElement('br'),
        'Enable ',
        appName,
        ' in ',
        pathEl,
        ', then try again.'
      );
    } else {
      const heading = document.createElement('strong');
      heading.textContent = 'Could not start recording: ';
      recError.append(heading, msg);
    }
  }
});

recPauseBtn.addEventListener('click', () => {
  recorder.togglePause();
  recPauseBtn.textContent = recorder.isPaused() ? 'Resume' : 'Pause';
});

recStopBtn.addEventListener('click', () => recorder.stop());

videoPlayer.addEventListener('timeupdate', () => {
  videoTimeReadout.textContent = formatTimeSec(videoPlayer.currentTime);
});

grabFrameBtn.addEventListener('click', async () => {
  if (!activeAsset || activeAsset.kind !== 'video') return;
  const w = videoPlayer.videoWidth;
  const h = videoPlayer.videoHeight;
  if (!w || !h) {
    showToast('Wait for video frame to load before grabbing.', true);
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(videoPlayer, 0, 0, w, h);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Frame grab failed'))), 'image/png')
  );
  const stamp = formatTimeSec(videoPlayer.currentTime);
  const id = createId('asset');
  const frameAsset: CaptureAsset = {
    id,
    sessionId: session.id,
    kind: 'image',
    name: `Frame @ ${stamp}`,
    mimeType: 'image/png',
    width: w,
    height: h,
    blobKey: `blob_${id}`,
    annotations: [],
    metadata: {
      ...activeAsset.metadata,
      capturedAt: new Date().toISOString(),
      viewportWidth: w,
      viewportHeight: h,
      mode: 'video-frame'
    },
    createdAt: Date.now()
  };
  await saveAssetWithBlob(frameAsset, blob);
  assets = await getSessionAssets(session.id);
  await renderTray();
  await selectAsset(frameAsset.id);
  updateReportPreview();
  await updateStorageMeter();
  showToast(`Grabbed frame @ ${stamp} for annotation.`);
});

trimInBtn.addEventListener('click', async () => {
  if (!activeAsset || activeAsset.kind !== 'video') return;
  const cur = activeAsset.trim ?? { startSec: 0, endSec: activeAsset.durationSec ?? videoPlayer.duration ?? 0 };
  activeAsset = { ...activeAsset, trim: { ...cur, startSec: videoPlayer.currentTime } };
  await updateAsset(activeAsset);
  renderVideoNotes();
});

trimOutBtn.addEventListener('click', async () => {
  if (!activeAsset || activeAsset.kind !== 'video') return;
  const cur = activeAsset.trim ?? { startSec: 0, endSec: activeAsset.durationSec ?? videoPlayer.duration ?? 0 };
  activeAsset = { ...activeAsset, trim: { ...cur, endSec: videoPlayer.currentTime } };
  await updateAsset(activeAsset);
  renderVideoNotes();
});

downloadVideoBtn.addEventListener('click', async () => {
  if (!activeAsset || activeAsset.kind !== 'video') return;
  const blob = await getBlob(activeAsset.blobKey);
  if (!blob) return;
  const extName = activeAsset.mimeType.includes('webm') ? 'webm' : 'mp4';
  const fname = buildCaptureFilename(activeAsset, session, settings.filename, extName);
  triggerDownload(blob, fname);
  showToast(`Downloaded ${fname}`);
});

videoNoteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeAsset || activeAsset.kind !== 'video') return;
  const text = videoNoteText.value.trim();
  if (!text) return;
  const note = {
    id: createId('note'),
    timeSec: videoPlayer.currentTime,
    category: videoNoteCat.value as VideoNoteCategory,
    text
  };
  activeAsset = { ...activeAsset, videoNotes: [...(activeAsset.videoNotes ?? []), note] };
  await updateAsset(activeAsset);
  videoNoteText.value = '';
  renderVideoNotes();
  updateReportPreview();
});

// Report builder events
rptDefectBtn.addEventListener('click', () => {
  session.report.mode = 'defect';
  renderReportForm();
  scheduleSaveReport();
});
rptGuidanceBtn.addEventListener('click', () => {
  session.report.mode = 'guidance';
  renderReportForm();
  scheduleSaveReport();
});

[
  [rptTitle, () => { session.report.title = rptTitle.value; }],
  [rptSeverity, () => { session.report.severity = rptSeverity.value as ReportSeverity; }],
  [rptFeedbackType, () => { session.report.feedbackType = rptFeedbackType.value as FeedbackType; }],
  [rptComponent, () => { session.report.component = rptComponent.value; }],
  [rptSummary, () => { session.report.summary = rptSummary.value; }],
  [rptSteps, () => { session.report.steps = rptSteps.value.split('\n'); }],
  [rptExpected, () => { session.report.expected = rptExpected.value; }],
  [rptActual, () => { session.report.actual = rptActual.value; }],
  [rptNextSteps, () => { session.report.nextSteps = rptNextSteps.value; }],
  [rptFormat, () => { session.report.formatTarget = rptFormat.value as ReportFormatTarget; }]
].forEach(([el, fn]) => {
  (el as HTMLElement).addEventListener('input', () => {
    (fn as () => void)();
    scheduleSaveReport();
  });
});

syncCalloutsBtn.addEventListener('click', () => {
  const steps = collectCalloutSteps(assets).map((c) => `[${c.assetName} #${c.number}] ${c.note}`);
  if (steps.length === 0) {
    showToast('No numbered callout pins found yet.', true);
    return;
  }
  session.report.steps = steps;
  rptSteps.value = steps.join('\n');
  scheduleSaveReport();
  showToast(`Synced ${steps.length} callout step(s).`);
});

copyReportBtn.addEventListener('click', async () => {
  const text = rptPreview.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
    announceStatus(srStatus, 'Report copied');
    showToast('Report markup copied to clipboard.');
  } catch {
    showToast('Clipboard copy failed.', true);
  }
});

exportZipBtn.addEventListener('click', async () => {
  if (assets.length === 0) {
    showToast('Capture or import at least one item before exporting.', true);
    return;
  }
  try {
    const preset = settings.exportPresets.find((p) => p.id === exportSizeSelect.value);
    const fname = await exportSessionZip(session, assets, getBlob, settings, preset, zipExportLayout);
    showToast(`Exported ${fname}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'ZIP export failed.', true);
  }
});

// Settings modal live controls
[
  'set-fn-title',
  'set-fn-size',
  'set-fn-preset',
  'set-fn-timestamp',
  'set-fn-strip-query',
  'set-fn-url',
  'set-fn-sep',
  'set-fn-maxlen',
  'set-fn-pattern'
].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', updateFilenamePreviewInModal);
  document.getElementById(id)?.addEventListener('change', updateFilenamePreviewInModal);
});

document.getElementById('set-fn-custom-toggle')?.addEventListener('change', (e) => {
  const checked = (e.target as HTMLInputElement).checked;
  (document.getElementById('custom-pattern-wrap') as HTMLDivElement).hidden = !checked;
  updateFilenamePreviewInModal();
});

document.getElementById('btn-add-vp')?.addEventListener('click', () => {
  const nameIn = document.getElementById('add-vp-name') as HTMLInputElement;
  const wIn = document.getElementById('add-vp-w') as HTMLInputElement;
  const hIn = document.getElementById('add-vp-h') as HTMLInputElement;
  const name = nameIn.value.trim();
  const width = Number(wIn.value);
  const height = Number(hIn.value);
  if (!name || !width || !height || width < 240 || height < 240) {
    showToast('Enter a valid preset name, width (≥240), and height (≥240).', true);
    return;
  }
  settings.viewportPresets.push({
    id: createId('vp'),
    name,
    width: Math.round(width),
    height: Math.round(height),
    category: width < 600 ? 'mobile' : width < 1024 ? 'tablet' : 'desktop',
    enabledByDefault: false
  });
  nameIn.value = '';
  wIn.value = '';
  hIn.value = '';
  renderViewportPresetEditor();
});

document.getElementById('btn-save-settings')?.addEventListener('click', async () => {
  const stamp: StampConfig = {
    enabled: (document.getElementById('set-stamp-enabled') as HTMLInputElement).checked,
    showTitle: (document.getElementById('set-stamp-title') as HTMLInputElement).checked,
    showUrl: (document.getElementById('set-stamp-url') as HTMLInputElement).checked,
    stripQueryParams: (document.getElementById('set-stamp-strip-query') as HTMLInputElement).checked,
    showViewport: (document.getElementById('set-stamp-viewport') as HTMLInputElement).checked,
    showTimestamp: (document.getElementById('set-stamp-time') as HTMLInputElement).checked,
    corner: (document.getElementById('set-stamp-corner') as HTMLSelectElement).value as StampCorner,
    placement: (document.getElementById('set-stamp-placement') as HTMLSelectElement).value as StampConfig['placement'],
    theme: (document.getElementById('set-stamp-theme') as HTMLSelectElement).value as StampTheme,
    fontSize: (document.getElementById('set-stamp-fontsize') as HTMLSelectElement).value as StampFontSize
  };
  const filename = readDraftFilenameConfig();
  settings = await saveSettings({
    stamp,
    filename,
    viewportPresets: settings.viewportPresets
  });
  engine.setGlobalStamp(settings.stamp);
  updateReportPreview();
  settingsDialog.close('saved');
  showToast('Settings saved.');
});

// Keyboard shortcuts in Studio
document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  const qaImportDialogEl = document.getElementById('qa-import-dialog') as HTMLDialogElement | null;
  if (
    !viewQa.hidden ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    settingsDialog.open ||
    textDialog.open ||
    projectDialog.open ||
    qaImportDialogEl?.open
  ) {
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) engine.redo();
    else engine.undo();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    engine.deleteSelected();
    return;
  }
  const toolKeys: Record<string, ToolType> = {
    v: 'select',
    a: 'arrow',
    r: 'rect',
    e: 'ellipse',
    p: 'pen',
    h: 'highlighter',
    n: 'callout',
    t: 'text',
    b: 'blur',
    c: 'crop'
  };
  const mapped = toolKeys[e.key.toLowerCase()];
  if (mapped) {
    engine.setTool(mapped);
    toolbarEl.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.tool === mapped));
    });
  }
});

void init();
