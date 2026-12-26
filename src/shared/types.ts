export type ViewportCategory = 'mobile' | 'tablet' | 'desktop';

export interface ViewportPreset {
  id: string;
  name: string;
  width: number;
  height: number;
  category: ViewportCategory;
  enabledByDefault: boolean;
}

export interface ExportSizePreset {
  id: string;
  name: string;
  maxWidth?: number;
  scale?: number;
  format: 'png' | 'jpeg';
  quality?: number;
}

export interface RecordingPreset {
  id: string;
  name: string;
  width?: number;
  height?: number;
}

export type StampCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type StampPlacement = 'overlay' | 'outside-bar';
export type StampTheme = 'dark' | 'light' | 'auto';
export type StampFontSize = 'sm' | 'md' | 'lg';

export interface StampConfig {
  enabled: boolean;
  showTitle: boolean;
  showUrl: boolean;
  stripQueryParams: boolean;
  showViewport: boolean;
  showTimestamp: boolean;
  corner: StampCorner;
  placement: StampPlacement;
  theme: StampTheme;
  fontSize: StampFontSize;
}

export interface FilenameConfig {
  useCustomPattern: boolean;
  customPattern: string;
  includeTitle: boolean;
  includeUrl: 'none' | 'host' | 'host-path';
  stripQueryParams: boolean;
  includeSize: boolean;
  includePreset: boolean;
  includeTimestamp: boolean;
  separator: '-' | '_';
  maxBaseLength: number;
}

export interface ExtensionSettings {
  viewportPresets: ViewportPreset[];
  exportPresets: ExportSizePreset[];
  matrixCaptureMode: 'visible' | 'fullpage';
  matrixSettleMs: number;
  stamp: StampConfig;
  filename: FilenameConfig;
  theme: 'system' | 'light' | 'dark';
}

export type CaptureMode =
  | 'visible'
  | 'fullpage'
  | 'region'
  | 'matrix'
  | 'recording'
  | 'video-frame'
  | 'imported';

export interface CaptureMetadata {
  url: string;
  title: string;
  capturedAt: string; // ISO string
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  userAgent: string;
  presetName?: string;
  clampedByScreen?: boolean;
  mode: CaptureMode;
}

export interface Point {
  x: number;
  y: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ArrowAnnotation {
  id: string;
  type: 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
}

export interface RectAnnotation {
  id: string;
  type: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  strokeWidth: number;
  fill?: string;
}

export interface EllipseAnnotation {
  id: string;
  type: 'ellipse';
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  strokeWidth: number;
}

export interface PenAnnotation {
  id: string;
  type: 'pen';
  points: Point[];
  color: string;
  strokeWidth: number;
}

export interface HighlighterAnnotation {
  id: string;
  type: 'highlighter';
  points: Point[];
  color: string;
  strokeWidth: number;
}

export interface CalloutAnnotation {
  id: string;
  type: 'callout';
  x: number;
  y: number;
  number: number;
  note: string;
  color: string;
  size: number;
}

export interface TextAnnotation {
  id: string;
  type: 'text';
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
}

export interface BlurAnnotation {
  id: string;
  type: 'blur';
  x: number;
  y: number;
  width: number;
  height: number;
  pixelSize: number;
}

export type AnnotationItem =
  | ArrowAnnotation
  | RectAnnotation
  | EllipseAnnotation
  | PenAnnotation
  | HighlighterAnnotation
  | CalloutAnnotation
  | TextAnnotation
  | BlurAnnotation;

export type ToolType =
  | 'select'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'pen'
  | 'highlighter'
  | 'callout'
  | 'text'
  | 'blur'
  | 'crop';

export type VideoNoteCategory = 'defect' | 'guidance' | 'note';

export interface VideoTimestampNote {
  id: string;
  timeSec: number;
  text: string;
  category: VideoNoteCategory;
}

export interface ExportFolder {
  id: string;
  name: string;
  createdAt: number;
  collapsed?: boolean;
}

export interface CaptureAsset {
  id: string;
  sessionId: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  width: number;
  height: number;
  durationSec?: number;
  blobKey: string;
  annotations: AnnotationItem[];
  crop?: CropRect;
  stampOverride?: Partial<StampConfig> | null;
  videoNotes?: VideoTimestampNote[];
  trim?: { startSec: number; endSec: number };
  folderId?: string | null;
  tags?: string[];
  metadata: CaptureMetadata;
  createdAt: number;
}

export type ReportMode = 'defect' | 'guidance';
export type ReportSeverity = 'critical' | 'high' | 'medium' | 'low';
export type FeedbackType = 'ux-visual' | 'responsive' | 'implementation' | 'copy' | 'accessibility';
export type ReportFormatTarget = 'github' | 'jira' | 'slack';

export interface ReportDraft {
  mode: ReportMode;
  title: string;
  severity: ReportSeverity;
  feedbackType: FeedbackType;
  component: string;
  summary: string;
  steps: string[];
  expected: string;
  actual: string;
  nextSteps: string;
  formatTarget: ReportFormatTarget;
}

export interface CaptureSession {
  id: string;
  name: string;
  description?: string;
  folders?: ExportFolder[];
  createdAt: number;
  updatedAt: number;
  report: ReportDraft;
  assetOrder: string[];
}

export type ZipExportLayout = 'folders' | 'flat' | 'viewport';

export type SitemapNodeStatus = 'pending' | 'visiting' | 'ok' | 'warning' | 'error' | 'skipped';
export type SitemapSource = 'seed' | 'sitemap-xml' | 'robots-txt' | 'link' | 'redirect';

export interface SitemapFinding {
  level: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface SitemapNode {
  id: string;
  url: string;
  normalizedUrl: string;
  parentUrl?: string;
  depth: number;
  source: SitemapSource;
  title?: string;
  status: SitemapNodeStatus;
  httpStatus?: number;
  redirectedTo?: string;
  findings: SitemapFinding[];
  assetIds: string[];
  visitedAt?: number;
}

export interface SitemapCrawlConfig {
  seedUrl: string;
  useSitemapXml: boolean;
  crawlLinks: boolean;
  maxPages: number;
  maxDepth: number;
  excludePatterns: string[];
  captureScreenshots: boolean;
  captureMode: 'visible' | 'fullpage';
  presetIds: string[];
  settleMs: number;
}

export interface SitemapRun {
  id: string;
  sessionId: string;
  rootOrigin: string;
  createdAt: number;
  updatedAt: number;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';
  config: SitemapCrawlConfig;
  nodes: SitemapNode[];
  errorMessage?: string;
}

export interface SitemapProbeResult {
  url: string;
  title: string;
  links: string[];
  findings: SitemapFinding[];
}

export type QaItemStatus = 'untested' | 'ok' | 'open' | 'issue' | 'na';

export interface QaComment {
  id: string;
  text: string;
  createdAt: number;
  kind?: 'note' | 'question' | 'issue';
}

export interface QaChecklistItem {
  id: string;
  section: string;
  title: string;
  description?: string;
  expected?: string;
  targetUrl?: string;
  status: QaItemStatus;
  comments: QaComment[];
  assetIds: string[];
  tags?: string[];
  updatedAt: number;
}

export interface QaGuide {
  id: string;
  sessionId: string;
  title: string;
  description?: string;
  source?: 'manual' | 'markdown' | 'csv' | 'json' | 'text' | 'sitemap' | 'synthesized';
  items: QaChecklistItem[];
  createdAt: number;
  updatedAt: number;
}

export interface PageProbeResult {
  url: string;
  title: string;
  innerWidth: number;
  innerHeight: number;
  outerWidth: number;
  outerHeight: number;
  devicePixelRatio: number;
  availWidth: number;
  availHeight: number;
  userAgent: string;
}

export function createDefaultReportDraft(): ReportDraft {
  return {
    mode: 'defect',
    title: '',
    severity: 'medium',
    feedbackType: 'ux-visual',
    component: '',
    summary: '',
    steps: [],
    expected: '',
    actual: '',
    nextSteps: '',
    formatTarget: 'github'
  };
}

export function createId(prefix = 'id'): string {
  let rand: string;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    rand = crypto.randomUUID().slice(0, 8);
  } else {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    rand = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}
