/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getCaptureViewport } from './capture_viewport';

describe('getCaptureViewport', () => {
  it('lays preserve_layout and canvas out at the measured width, zoomed', () => {
    for (const id of ['preserve_layout', 'canvas']) {
      expect(getCaptureViewport({ id, dimensions: { width: 1600, height: 900 } })).toEqual({
        width: 1600,
        zoom: 2,
        devicePixels: 5_760_000,
      });
    }
  });

  it('rounds fractional measured sizes', () => {
    expect(
      getCaptureViewport({ id: 'preserve_layout', dimensions: { width: 1599.6, height: 900.4 } })
    ).toEqual({ width: 1600, zoom: 2, devicePixels: 5_760_000 });
  });

  it('lays out at maxWidth when the measured width is wider, and zooms for that size', () => {
    // 7680 x 400 at zoom 2 is 12.3Mpx, within the 24Mpx zoom-2 budget.
    expect(
      getCaptureViewport(
        { id: 'preserve_layout', dimensions: { width: 14400, height: 400 } },
        { maxWidth: 7680 }
      )
    ).toEqual({ width: 7680, zoom: 2, devicePixels: 7680 * 400 * 4 });
  });

  it.each([
    ['no layout', undefined],
    ['the print layout', { id: 'print', dimensions: { width: 1600, height: 900 } }],
    ['no id (print by default)', { dimensions: { width: 1600, height: 900 } }],
    ['no dimensions', { id: 'preserve_layout' }],
    ['NaN dimensions', { id: 'preserve_layout', dimensions: { width: NaN, height: 900 } }],
    ['zero dimensions', { id: 'preserve_layout', dimensions: { width: 0, height: 900 } }],
  ])('falls back to 1950px at zoom 1 for %s', (_, layout) => {
    expect(getCaptureViewport(layout)).toEqual({ width: 1950, zoom: 1 });
  });
});
