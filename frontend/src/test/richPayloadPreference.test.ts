import { beforeEach, describe, expect, it } from 'vitest';

import {
  RENDER_RICH_PAYLOADS_KEY,
  getSavedRenderRichPayloads,
  setSavedRenderRichPayloads,
} from '../utils/richPayloadPreference';

describe('richPayloadPreference utilities', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to on when unset', () => {
    expect(getSavedRenderRichPayloads()).toBe(true);
  });

  it('stays off once switched off', () => {
    setSavedRenderRichPayloads(false);
    expect(localStorage.getItem(RENDER_RICH_PAYLOADS_KEY)).toBe('false');
    expect(getSavedRenderRichPayloads()).toBe(false);
  });

  it('persists when enabled again', () => {
    setSavedRenderRichPayloads(false);
    setSavedRenderRichPayloads(true);
    expect(getSavedRenderRichPayloads()).toBe(true);
  });
});
