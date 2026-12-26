import { ext } from '../shared/browser-api';
import {
  countSessionAssets,
  createSession,
  getOrCreateActiveSession,
  listSessions
} from '../shared/db';
import type { CommandResult, ExtensionMessage } from '../shared/messages';
import { DEFAULT_RECORDING_PRESETS } from '../shared/presets';
import { loadSettings, saveSettings, setActiveSessionId } from '../shared/settings';
import type { CaptureSession, ExtensionSettings } from '../shared/types';

const sessionSelect = document.getElementById('session-select') as HTMLSelectElement;
const sessionCountEl = document.getElementById('session-count') as HTMLSpanElement;
const newSessionBtn = document.getElementById('btn-new-session') as HTMLButtonElement;
const openStudioBtn = document.getElementById('btn-open-studio') as HTMLButtonElement;
const settingsBtn = document.getElementById('btn-settings') as HTMLButtonElement;

const visibleBtn = document.getElementById('btn-visible') as HTMLButtonElement;
const fullpageBtn = document.getElementById('btn-fullpage') as HTMLButtonElement;
const regionBtn = document.getElementById('btn-region') as HTMLButtonElement;
const delayedBtn = document.getElementById('btn-delayed') as HTMLButtonElement;

const modeVisibleBtn = document.getElementById('matrix-mode-visible') as HTMLButtonElement;
const modeFullBtn = document.getElementById('matrix-mode-full') as HTMLButtonElement;
const presetChipsEl = document.getElementById('preset-chips') as HTMLDivElement;
const matrixBtn = document.getElementById('btn-matrix') as HTMLButtonElement;
const progressWrap = document.getElementById('progress-wrap') as HTMLDivElement;
const progressBar = document.getElementById('progress-bar') as HTMLDivElement;
const progressLabel = document.getElementById('progress-label') as HTMLSpanElement;

const recPresetSelect = document.getElementById('rec-preset') as HTMLSelectElement;
const recordBtn = document.getElementById('btn-record') as HTMLButtonElement;

const stampSummaryEl = document.getElementById('stamp-summary') as HTMLSpanElement;
const statusMsgEl = document.getElementById('status-msg') as HTMLParagraphElement;

let settings: ExtensionSettings;
let activeSession: CaptureSession;
let selectedPresetIds = new Set<string>();
let matrixMode: 'visible' | 'fullpage' = 'visible';

function setStatus(text: string, isError = false): void {
  statusMsgEl.textContent = text;
  statusMsgEl.classList.toggle('error', isError);
}

function setBusy(busy: boolean): void {
  [visibleBtn, fullpageBtn, regionBtn, delayedBtn, matrixBtn, recordBtn].forEach((b) => {
    b.disabled = busy;
  });
}

function updateMatrixButton(): void {
  const n = selectedPresetIds.size;
  matrixBtn.textContent = n === 0 ? 'Select at least 1 size' : `Capture Matrix (${n} ${n === 1 ? 'size' : 'sizes'})`;
  matrixBtn.disabled = n === 0;
}

function renderPresetChips(): void {
  presetChipsEl.replaceChildren();
  for (const preset of settings.viewportPresets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.setAttribute('aria-pressed', String(selectedPresetIds.has(preset.id)));
    const sizeEl = document.createElement('small');
    sizeEl.textContent = `${preset.width}×${preset.height}`;
    btn.append(`${preset.name} `, sizeEl);
    btn.addEventListener('click', () => {
      if (selectedPresetIds.has(preset.id)) {
        selectedPresetIds.delete(preset.id);
      } else {
        selectedPresetIds.add(preset.id);
      }
      btn.setAttribute('aria-pressed', String(selectedPresetIds.has(preset.id)));
      updateMatrixButton();
    });
    presetChipsEl.appendChild(btn);
  }
  updateMatrixButton();
}

function renderStampSummary(): void {
  const s = settings.stamp;
  if (!s.enabled) {
    stampSummaryEl.textContent = 'Corner stamp: Off · Customizable in Settings';
    return;
  }
  const fields: string[] = [];
  if (s.showTitle) fields.push('Title');
  if (s.showUrl) fields.push('URL');
  if (s.showViewport) fields.push('Size');
  if (s.showTimestamp) fields.push('Time');
  const cornerLabel = s.corner.replace('-', ' ');
  const styleLabel = s.placement === 'outside-bar' ? 'outside bar' : 'pill';
  stampSummaryEl.textContent = `Stamp: ${fields.join(' + ') || 'None'} (${cornerLabel}, ${styleLabel})`;
}

async function refreshSessions(): Promise<void> {
  const all = await listSessions();
  sessionSelect.replaceChildren();
  for (const sess of all) {
    const opt = document.createElement('option');
    opt.value = sess.id;
    opt.textContent = sess.name;
    if (sess.id === activeSession.id) opt.selected = true;
    sessionSelect.appendChild(opt);
  }
  const count = await countSessionAssets(activeSession.id);
  sessionCountEl.textContent = String(count);
}

async function sendBg(msg: ExtensionMessage): Promise<CommandResult> {
  return (await ext.runtime.sendMessage<CommandResult>(msg)) ?? { ok: false, error: 'No response' };
}

async function getCurrentTabId(): Promise<number | undefined> {
  const tabs = await ext.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id;
}

async function runCapture(label: string, msg: ExtensionMessage, closeAfter = true): Promise<void> {
  setBusy(true);
  setStatus(label);
  try {
    const res = await sendBg(msg);
    if (!res.ok) {
      setStatus(res.error ?? 'Capture failed.', true);
      return;
    }
    setStatus('Captured!');
    await refreshSessions();
    if (closeAfter) {
      window.close();
    }
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
  } finally {
    setBusy(false);
  }
}

async function init(): Promise<void> {
  settings = await loadSettings();
  activeSession = await getOrCreateActiveSession();
  matrixMode = settings.matrixCaptureMode;

  selectedPresetIds = new Set(
    settings.viewportPresets.filter((p) => p.enabledByDefault).map((p) => p.id)
  );
  if (selectedPresetIds.size === 0 && settings.viewportPresets[0]) {
    selectedPresetIds.add(settings.viewportPresets[0].id);
  }

  modeVisibleBtn.setAttribute('aria-pressed', String(matrixMode === 'visible'));
  modeFullBtn.setAttribute('aria-pressed', String(matrixMode === 'fullpage'));

  for (const rp of DEFAULT_RECORDING_PRESETS) {
    if (!rp.width || !rp.height) continue;
    const opt = document.createElement('option');
    opt.value = rp.id;
    opt.textContent = rp.name;
    recPresetSelect.appendChild(opt);
  }

  await refreshSessions();
  renderPresetChips();
  renderStampSummary();

  ext.runtime.onMessage.addListener((raw) => {
    const msg = raw as ExtensionMessage;
    if (msg?.type === 'CAPTURE_PROGRESS') {
      progressWrap.hidden = false;
      const pct = msg.total > 0 ? Math.round((msg.current / msg.total) * 100) : 0;
      progressBar.style.width = `${pct}%`;
      progressLabel.textContent = msg.label;
    }
  });
}

sessionSelect.addEventListener('change', async () => {
  await setActiveSessionId(sessionSelect.value);
  activeSession = await getOrCreateActiveSession(sessionSelect.value);
  await refreshSessions();
});

newSessionBtn.addEventListener('click', async () => {
  activeSession = await createSession();
  await refreshSessions();
  setStatus(`Created "${activeSession.name}"`);
});

openStudioBtn.addEventListener('click', async () => {
  await sendBg({ type: 'OPEN_STUDIO', sessionId: activeSession.id });
  window.close();
});

settingsBtn.addEventListener('click', async () => {
  await sendBg({ type: 'OPEN_STUDIO', sessionId: activeSession.id, openSettings: true });
  window.close();
});

visibleBtn.addEventListener('click', async () => {
  const tabId = await getCurrentTabId();
  await runCapture('Capturing viewport…', { type: 'CAPTURE_VISIBLE', sessionId: activeSession.id, tabId });
});

fullpageBtn.addEventListener('click', async () => {
  const tabId = await getCurrentTabId();
  progressWrap.hidden = false;
  await runCapture('Capturing full page…', { type: 'CAPTURE_FULL_PAGE', sessionId: activeSession.id, tabId });
});

regionBtn.addEventListener('click', async () => {
  const tabId = await getCurrentTabId();
  setStatus('Select element or drag on page…');
  // Do not await inside popup — Safari closes popup when user interacts with page.
  void sendBg({ type: 'CAPTURE_REGION', sessionId: activeSession.id, tabId });
  window.close();
});

delayedBtn.addEventListener('click', async () => {
  const tabId = await getCurrentTabId();
  setStatus('Capturing in 3s…');
  void sendBg({ type: 'CAPTURE_DELAYED', delaySec: 3, sessionId: activeSession.id, tabId });
  window.close();
});

modeVisibleBtn.addEventListener('click', async () => {
  matrixMode = 'visible';
  modeVisibleBtn.setAttribute('aria-pressed', 'true');
  modeFullBtn.setAttribute('aria-pressed', 'false');
  settings = await saveSettings({ matrixCaptureMode: 'visible' });
});

modeFullBtn.addEventListener('click', async () => {
  matrixMode = 'fullpage';
  modeVisibleBtn.setAttribute('aria-pressed', 'false');
  modeFullBtn.setAttribute('aria-pressed', 'true');
  settings = await saveSettings({ matrixCaptureMode: 'fullpage' });
});

matrixBtn.addEventListener('click', async () => {
  const tabId = await getCurrentTabId();
  progressWrap.hidden = false;
  progressBar.style.width = '5%';
  progressLabel.textContent = 'Opening viewport capture window…';
  await runCapture('Running viewport matrix…', {
    type: 'CAPTURE_MATRIX',
    presetIds: Array.from(selectedPresetIds),
    mode: matrixMode,
    sessionId: activeSession.id,
    tabId
  });
});

recordBtn.addEventListener('click', async () => {
  const tabId = await getCurrentTabId();
  await sendBg({
    type: 'OPEN_STUDIO',
    sessionId: activeSession.id,
    view: 'recorder',
    tabId,
    presetId: recPresetSelect.value || undefined
  });
  window.close();
});

void init();
