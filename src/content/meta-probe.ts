import type { PageProbeResult } from '../shared/types';

declare global {
  interface Window {
    __defectStudioLastProbe?: PageProbeResult;
  }
}

function probePage(): PageProbeResult {
  const result: PageProbeResult = {
    url: window.location.href,
    title: document.title || '',
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    availWidth: window.screen?.availWidth ?? window.outerWidth,
    availHeight: window.screen?.availHeight ?? window.outerHeight,
    userAgent: navigator.userAgent
  };
  window.__defectStudioLastProbe = result;
  return result;
}

probePage();
