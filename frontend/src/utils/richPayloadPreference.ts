// Browser-local preference for rendering GIFs (MeshCore Open payloads and Giphy
// links) and emoji reactions instead of their raw text. A pure display tweak,
// stored per-browser in localStorage. GIF rendering fetches images from
// media.giphy.com; this fork shows them unless switched off.

export const RENDER_RICH_PAYLOADS_KEY = 'remoteterm-render-rich-payloads';

export function getSavedRenderRichPayloads(): boolean {
  try {
    return localStorage.getItem(RENDER_RICH_PAYLOADS_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setSavedRenderRichPayloads(enabled: boolean): void {
  try {
    localStorage.setItem(RENDER_RICH_PAYLOADS_KEY, String(enabled));
  } catch {
    // localStorage may be unavailable
  }
}
