import { ext } from '../shared/browser-api';
import { DEFAULT_RECORDING_PRESETS } from '../shared/presets';
import { createId, type CaptureAsset } from '../shared/types';

function pickSupportedMimeType(): string {
  const candidates = [
    'video/mp4;codecs=h264,aac',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  for (const t of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) {
      return t;
    }
  }
  return '';
}

export interface RecorderOptions {
  targetTabId?: number;
  targetTabTitle?: string;
  targetTabUrl?: string;
  presetId?: string;
  includeMic: boolean;
  enableLiveAnnotator: boolean;
}

export class StudioRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private displayStream: MediaStream | null = null;
  private micStream: MediaStream | null = null;
  private mixedStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private rafId = 0;
  private activeTargetTabId: number | undefined;

  public isRecording(): boolean {
    return this.mediaRecorder !== null && this.mediaRecorder.state !== 'inactive';
  }

  public isPaused(): boolean {
    return this.mediaRecorder?.state === 'paused';
  }

  public async start(
    sessionId: string,
    opts: RecorderOptions,
    onTick: (elapsedSec: number) => void,
    onComplete: (asset: CaptureAsset, blob: Blob) => void,
    onStateChange: (state: 'recording' | 'paused' | 'stopped') => void
  ): Promise<void> {
    this.chunks = [];
    this.activeTargetTabId = opts.targetTabId;

    const preset = DEFAULT_RECORDING_PRESETS.find((p) => p.id === opts.presetId);

    if (opts.enableLiveAnnotator && typeof opts.targetTabId === 'number') {
      await ext.runtime
        .sendMessage({ type: 'LIVE_ANNOTATOR_START', tabId: opts.targetTabId })
        .catch(() => {});
    }

    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser' } as MediaTrackConstraints,
      audio: true
    });
    this.displayStream = displayStream;

    let videoTrack = displayStream.getVideoTracks()[0];
    let recWidth = videoTrack?.getSettings().width ?? 1280;
    let recHeight = videoTrack?.getSettings().height ?? 720;

    // Optional canvas downscaling if user selected a specific recording preset.
    let outputVideoStream: MediaStream = new MediaStream([videoTrack]);
    if (preset?.width && preset?.height && (recWidth > preset.width || recHeight > preset.height)) {
      const videoEl = document.createElement('video');
      videoEl.srcObject = displayStream;
      videoEl.muted = true;
      await videoEl.play();

      const scale = Math.min(preset.width / recWidth, preset.height / recHeight, 1);
      const outW = Math.max(2, Math.round(recWidth * scale));
      const outH = Math.max(2, Math.round(recHeight * scale));
      recWidth = outW;
      recHeight = outH;

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d')!;
      const drawLoop = () => {
        if (!this.displayStream) return;
        ctx.drawImage(videoEl, 0, 0, outW, outH);
        this.rafId = requestAnimationFrame(drawLoop);
      };
      drawLoop();
      outputVideoStream = canvas.captureStream(30);
    }

    const finalTracks: MediaStreamTrack[] = [...outputVideoStream.getVideoTracks()];

    // Optional microphone + system audio mixing
    const systemAudioTracks = displayStream.getAudioTracks();
    let micAudioTracks: MediaStreamTrack[] = [];
    if (opts.includeMic) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        micAudioTracks = this.micStream.getAudioTracks();
      } catch {
        // Proceed silently without mic if user denied mic access.
      }
    }

    if (systemAudioTracks.length > 0 && micAudioTracks.length > 0) {
      this.audioCtx = new AudioContext();
      const dest = this.audioCtx.createMediaStreamDestination();
      this.audioCtx.createMediaStreamSource(new MediaStream(systemAudioTracks)).connect(dest);
      this.audioCtx.createMediaStreamSource(new MediaStream(micAudioTracks)).connect(dest);
      finalTracks.push(...dest.stream.getAudioTracks());
    } else if (micAudioTracks.length > 0) {
      finalTracks.push(...micAudioTracks);
    } else if (systemAudioTracks.length > 0) {
      finalTracks.push(...systemAudioTracks);
    }

    this.mixedStream = new MediaStream(finalTracks);
    const mimeType = pickSupportedMimeType();
    this.mediaRecorder = mimeType
      ? new MediaRecorder(this.mixedStream, { mimeType })
      : new MediaRecorder(this.mixedStream);

    this.startedAt = Date.now();
    const tickTimer = window.setInterval(() => {
      if (this.isRecording() && !this.isPaused()) {
        onTick((Date.now() - this.startedAt) / 1000);
      }
    }, 250);

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.chunks.push(e.data);
      }
    };

    this.mediaRecorder.onstop = () => {
      window.clearInterval(tickTimer);
      const durationSec = Math.max(0.1, (Date.now() - this.startedAt) / 1000);
      const actualMime = this.mediaRecorder?.mimeType || mimeType || 'video/mp4';
      const isMp4 = actualMime.includes('mp4');
      const blob = new Blob(this.chunks, { type: isMp4 ? 'video/mp4' : 'video/webm' });

      const id = createId('asset');
      const asset: CaptureAsset = {
        id,
        sessionId,
        kind: 'video',
        name: `Recording (${Math.round(durationSec)}s)`,
        mimeType: blob.type,
        width: recWidth,
        height: recHeight,
        durationSec,
        blobKey: `blob_${id}`,
        annotations: [],
        videoNotes: [],
        metadata: {
          url: opts.targetTabUrl || '',
          title: opts.targetTabTitle || 'Screen Recording',
          capturedAt: new Date().toISOString(),
          viewportWidth: recWidth,
          viewportHeight: recHeight,
          dpr: 1,
          userAgent: navigator.userAgent,
          presetName: preset?.name,
          mode: 'recording'
        },
        createdAt: Date.now()
      };

      this.cleanup();
      onStateChange('stopped');
      onComplete(asset, blob);
    };

    videoTrack.addEventListener('ended', () => {
      this.stop();
    });

    this.mediaRecorder.start(250);
    onStateChange('recording');
  }

  public togglePause(): void {
    if (!this.mediaRecorder) return;
    if (this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.pause();
    } else if (this.mediaRecorder.state === 'paused') {
      this.mediaRecorder.resume();
    }
  }

  public stop(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    } else {
      this.cleanup();
    }
  }

  private cleanup(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.displayStream?.getTracks().forEach((t) => t.stop());
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.mixedStream?.getTracks().forEach((t) => t.stop());
    void this.audioCtx?.close().catch(() => {});

    if (typeof this.activeTargetTabId === 'number') {
      void ext.runtime
        .sendMessage({ type: 'LIVE_ANNOTATOR_STOP', tabId: this.activeTargetTabId })
        .catch(() => {});
    }

    this.displayStream = null;
    this.micStream = null;
    this.mixedStream = null;
    this.audioCtx = null;
    this.mediaRecorder = null;
    this.activeTargetTabId = undefined;
  }
}
