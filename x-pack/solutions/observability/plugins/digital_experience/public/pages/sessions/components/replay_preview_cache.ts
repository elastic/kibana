/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayThumbnailSnapshot } from '@kbn/session-replay-player';

/**
 * A recording's first frame never changes, and reading it costs a page of replay records, so the
 * frames read are kept across rows and pages of the table. The newest few stay; a frame can be
 * large.
 */
export const MAX_CACHED_PREVIEWS = 25;

const previews = new Map<string, ReplayThumbnailSnapshot | null>();

/** `undefined` when the session's frame was never read; `null` when it has no first frame. */
export function getCachedPreview(key: string): ReplayThumbnailSnapshot | null | undefined {
  const preview = previews.get(key);
  if (preview === undefined) {
    return undefined;
  }
  // Reinserted so that the entry read last is the last to go.
  previews.delete(key);
  previews.set(key, preview);
  return preview;
}

export function cachePreview(key: string, preview: ReplayThumbnailSnapshot | null): void {
  previews.delete(key);
  previews.set(key, preview);
  for (const oldest of previews.keys()) {
    if (previews.size <= MAX_CACHED_PREVIEWS) {
      break;
    }
    previews.delete(oldest);
  }
}

export function clearCachedPreviews(): void {
  previews.clear();
}
