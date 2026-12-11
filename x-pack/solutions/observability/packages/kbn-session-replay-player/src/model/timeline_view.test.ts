/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { deriveTimelineView } from './timeline_view';

const index = (overrides: Partial<Parameters<typeof deriveTimelineView>[0]['index']> = {}) => ({
  size: 3,
  durationMs: 10_000,
  startTimestamp: 1_000,
  idleRanges: () => [{ startMs: 2_000, endMs: 8_000 }],
  ...overrides,
});

describe('deriveTimelineView', () => {
  it('uses what has loaded when nothing else is declared', () => {
    const view = deriveTimelineView({ index: index(), loadingComplete: false, offsetMs: 0 });

    expect(view).toMatchObject({
      durationMs: 10_000,
      startTimestamp: 1_000,
      loadedEndMs: 10_000,
      isInactive: false,
    });
  });

  it('shows the declared length while loading continues', () => {
    const view = deriveTimelineView({
      index: index(),
      meta: { startTimestamp: 1_000, endTimestamp: 61_000 },
      loadingComplete: false,
      offsetMs: 0,
    });

    expect(view.durationMs).toBe(60_000);
    expect(view.loadedEndMs).toBe(10_000);
  });

  it('drops the declared length once loading completes', () => {
    const view = deriveTimelineView({
      index: index(),
      meta: { startTimestamp: 1_000, endTimestamp: 61_000 },
      loadingComplete: true,
      offsetMs: 0,
    });

    expect(view.durationMs).toBe(10_000);
  });

  it('falls back to the declared start and has no loaded end before any event arrives', () => {
    const view = deriveTimelineView({
      index: index({ size: 0, durationMs: 0, startTimestamp: undefined, idleRanges: () => [] }),
      meta: { startTimestamp: 5_000, endTimestamp: 9_000 },
      loadingComplete: false,
      offsetMs: 0,
    });

    expect(view).toMatchObject({
      startTimestamp: 5_000,
      loadedEndMs: undefined,
      durationMs: 4_000,
    });
  });

  it('works without an index', () => {
    expect(deriveTimelineView({ loadingComplete: false, offsetMs: 0 })).toEqual({
      durationMs: 0,
      startTimestamp: undefined,
      loadedEndMs: undefined,
      idleRanges: [],
      isInactive: false,
    });
  });

  it('reports the playhead as inactive inside an idle range', () => {
    const view = deriveTimelineView({ index: index(), loadingComplete: true, offsetMs: 5_000 });

    expect(view.isInactive).toBe(true);
  });
});
