import type { CropRect, PageProbeResult, SitemapCrawlConfig, SitemapRun } from './types';

export type ExtensionMessage =
  | { type: 'CAPTURE_VISIBLE'; sessionId?: string; tabId?: number }
  | { type: 'CAPTURE_DELAYED'; delaySec: number; sessionId?: string; tabId?: number }
  | { type: 'CAPTURE_FULL_PAGE'; sessionId?: string; tabId?: number }
  | { type: 'CAPTURE_REGION'; sessionId?: string; tabId?: number }
  | {
      type: 'CAPTURE_MATRIX';
      presetIds: string[];
      mode: 'visible' | 'fullpage';
      sessionId?: string;
      tabId?: number;
    }
  | {
      type: 'OPEN_STUDIO';
      sessionId?: string;
      view?: 'annotator' | 'recorder';
      tabId?: number;
      presetId?: string;
      openSettings?: boolean;
    }
  | {
      type: 'RESIZE_WINDOW_FOR_RECORDING';
      tabId: number;
      width: number;
      height: number;
    }
  | { type: 'LIVE_ANNOTATOR_START'; tabId: number }
  | { type: 'LIVE_ANNOTATOR_STOP'; tabId: number }
  | { type: 'LIVE_ANNOTATOR_TOGGLE_MODE' }
  | {
      type: 'REGION_PICKED';
      rect: CropRect;
      dpr: number;
      meta: PageProbeResult;
    }
  | { type: 'REGION_CANCELLED' }
  | { type: 'SCROLL_PREPARE' }
  | { type: 'SCROLL_STEP'; y: number; hideFixed: boolean }
  | { type: 'SCROLL_RESTORE' }
  | {
      type: 'CAPTURE_PROGRESS';
      current: number;
      total: number;
      label: string;
    }
  | {
      type: 'SESSION_UPDATED';
      sessionId: string;
      assetId?: string;
    }
  | {
      type: 'SITEMAP_START_CRAWL';
      sessionId: string;
      config: SitemapCrawlConfig;
    }
  | { type: 'SITEMAP_PAUSE_CRAWL' }
  | { type: 'SITEMAP_RESUME_CRAWL' }
  | { type: 'SITEMAP_CANCEL_CRAWL' }
  | {
      type: 'SITEMAP_PROGRESS';
      run: SitemapRun;
      visited: number;
      total: number;
      currentUrl: string;
    };

export interface CommandResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}
