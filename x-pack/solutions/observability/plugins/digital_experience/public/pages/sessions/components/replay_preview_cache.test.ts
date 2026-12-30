/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventType, NodeType } from '@rrweb/types';
import type { ReplayThumbnailSnapshot } from '@kbn/session-replay-player';
import {
  MAX_CACHED_PREVIEWS,
  cachePreview,
  clearCachedPreviews,
  getCachedPreview,
} from './replay_preview_cache';

const snapshot = (width: number): ReplayThumbnailSnapshot => ({
  viewport: { width, height: 600 },
  fullSnapshot: {
    type: EventType.FullSnapshot,
    timestamp: 0,
    data: {
      node: { type: NodeType.Document, childNodes: [], id: 1 },
      initialOffset: { top: 0, left: 0 },
    },
  },
});

describe('replay preview cache', () => {
  beforeEach(clearCachedPreviews);

  it('has nothing for a session that was never read', () => {
    expect(getCachedPreview('shop:s-1')).toBeUndefined();
  });

  it('keeps a frame, and a recording without one', () => {
    cachePreview('shop:s-1', snapshot(800));
    cachePreview('shop:s-2', null);

    expect(getCachedPreview('shop:s-1')).toEqual(snapshot(800));
    expect(getCachedPreview('shop:s-2')).toBeNull();
  });

  it('keeps the frames of different services apart', () => {
    cachePreview('shop:s-1', snapshot(800));

    expect(getCachedPreview('cart:s-1')).toBeUndefined();
  });

  it('drops the frame read longest ago once it is full', () => {
    for (let i = 0; i < MAX_CACHED_PREVIEWS; i++) {
      cachePreview(`shop:s-${i}`, snapshot(i));
    }
    // Reading s-0 makes s-1 the oldest.
    getCachedPreview('shop:s-0');

    cachePreview('shop:extra', snapshot(1));

    expect(getCachedPreview('shop:s-1')).toBeUndefined();
    expect(getCachedPreview('shop:s-0')).toEqual(snapshot(0));
    expect(getCachedPreview('shop:extra')).toEqual(snapshot(1));
  });
});
