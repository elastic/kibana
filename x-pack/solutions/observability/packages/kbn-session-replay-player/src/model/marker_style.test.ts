/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayMarkerSize } from '../types';
import {
  breakOffsetPxOf,
  iconSizePx,
  placementOf,
  placementOffsetPxOf,
  shapeOf,
  shapeSizePx,
} from './marker_style';

const SIZES: readonly ReplayMarkerSize[] = ['xxs', 'xs', 's', 'm', 'l'];

describe('marker styles', () => {
  describe('defaults', () => {
    it('place markers below the line as squares', () => {
      expect([placementOf(undefined, 'click'), shapeOf(undefined)]).toEqual(['below', 'square']);
    });

    it('size squares, dots and ticks at xxs, and icons at xs', () => {
      expect([
        shapeSizePx(undefined),
        shapeSizePx({ shape: 'tick' }),
        iconSizePx(undefined),
      ]).toEqual([4, 1, 12]);
    });

    it('put icons 12px from the line and the other shapes 8px', () => {
      expect([placementOffsetPxOf(undefined, true), placementOffsetPxOf(undefined, false)]).toEqual(
        [12, 8]
      );
    });

    it('cut 1px from each side of a break', () => {
      expect(breakOffsetPxOf(undefined, 'navigation')).toBe(1);
    });
  });

  describe('sizes', () => {
    it.each([
      ['tick', [1, 2, 4, 8, 12]],
      ['square', [4, 6, 8, 12, 16]],
      ['dot', [4, 6, 8, 12, 16]],
    ] as const)('grow a %s from xxs to l', (shape, pixels) => {
      expect(SIZES.map((size) => shapeSizePx({ shape, size }))).toEqual(pixels);
    });

    it('grow an icon from xxs to l', () => {
      expect(SIZES.map((size) => iconSizePx({ size }))).toEqual([8, 12, 16, 20, 24]);
    });
  });

  describe('overrides', () => {
    it('take the offset of the style, and never a negative one', () => {
      expect([
        placementOffsetPxOf({ placementOffsetPx: 20 }, true),
        placementOffsetPxOf({ placementOffsetPx: -5 }, false),
        breakOffsetPxOf({ navigation: { breakOffsetPx: -2 } }, 'navigation'),
        breakOffsetPxOf({ navigation: { breakOffsetPx: 0 } }, 'navigation'),
      ]).toEqual([20, 0, 0, 0]);
    });
  });
});
