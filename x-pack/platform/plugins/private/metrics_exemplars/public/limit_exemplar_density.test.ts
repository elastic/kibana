/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensXYOverlayDatum } from '@kbn/lens-common';
import { range } from 'lodash';
import { SLICE_COUNT } from './constants';
import { limitExemplarDensity, limitVerticalDensity } from './limit_exemplar_density';

const RANGE = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-01T08:00:00.000Z' };
const START = Date.parse(RANGE.from);
const END = Date.parse(RANGE.to);
const SLICE_WIDTH = (END - START) / SLICE_COUNT;
const MINUTE = 60 * 1000;

/** An exemplar at the start of a slice. `offset` moves it later, e.g. to keep several in one slice apart. */
const generateExemplar = ({ slice = 0, offset = 0, value = 1 } = {}): LensXYOverlayDatum => ({
  '@timestamp': new Date(START + slice * SLICE_WIDTH + offset).toISOString(),
  value,
});

/** Exemplars in the first slice, a minute apart and oldest first. */
const allInOneSliceDataset = (...values: number[]) =>
  values.map((value, index) => generateExemplar({ offset: index * MINUTE, value }));

/** One exemplar in each given slice, all with the same value. */
const spreadInSlices = (...slices: number[]) => slices.map((slice) => generateExemplar({ slice }));

const getExemplarValues = (exemplars: LensXYOverlayDatum[]) => exemplars.map(({ value }) => value);

describe('limitVerticalDensity', () => {
  it.each([
    ['always keeps the highest value', [20, 100, 60], 1000, [100]],
    ['keeps a value more than the threshold below', [100, 40], 50, [100, 40]],
    ['drops a value within the threshold', [100, 60], 50, [100]],
    ['drops a value exactly at the threshold', [100, 50], 50, [100]],
    ['measures against the last kept value, not the previous one', [100, 60, 20], 50, [100, 20]],
    ['keeps one of several equal values', [5, 5, 5], 0, [5]],
  ])('%s', (_, values, threshold, kept) => {
    expect(
      getExemplarValues(limitVerticalDensity(allInOneSliceDataset(...values), threshold))
    ).toEqual(kept);
  });

  it('prefers the newer of two equal values', () => {
    const [older, newer] = allInOneSliceDataset(5, 5);

    expect(limitVerticalDensity([older, newer], 0)).toEqual([newer]);
  });
});

describe('limitExemplarDensity', () => {
  describe('time slices', () => {
    it('keeps one exemplar per slice when the values are equal', () => {
      expect(limitExemplarDensity(spreadInSlices(0, 0, 1, 1, 2), RANGE)).toHaveLength(3);
    });

    it('cuts the whole time range into SLICE_COUNT slices', () => {
      expect(limitExemplarDensity(spreadInSlices(...range(SLICE_COUNT)), RANGE)).toHaveLength(
        SLICE_COUNT
      );
    });

    it('cuts the slices from the time range, not from the span of the data', () => {
      // Both sit a minute apart in the first slice. Slicing that minute instead would split them.
      expect(limitExemplarDensity(allInOneSliceDataset(5, 5), RANGE)).toHaveLength(1);
    });

    it.each([
      ['before the start into the first slice', -1, 0],
      ['at the end into the last slice', SLICE_COUNT, SLICE_COUNT - 1],
    ])('folds an exemplar %s', (_, outside, nearest) => {
      expect(limitExemplarDensity(spreadInSlices(nearest, outside), RANGE)).toHaveLength(1);
    });
  });

  describe('threshold', () => {
    it('derives the threshold from the whole chart, not from each slice', () => {
      const firstSlice = allInOneSliceDataset(100, 95, 90);
      const outlier = generateExemplar({ slice: SLICE_COUNT - 1, value: 0 });

      const alone = limitExemplarDensity(firstSlice, RANGE);
      const withOutlier = limitExemplarDensity([...firstSlice, outlier], RANGE);

      // Alone, the threshold is about 8, so 90 survives. The outlier in the last slice raises it
      // to about 83, so only 100 does.
      expect(getExemplarValues(alone)).toEqual([100, 90]);
      expect(getExemplarValues(withOutlier)).toEqual([100, outlier.value]);
    });
  });

  it('returns the input unchanged without a time range', () => {
    const exemplars = allInOneSliceDataset(5, 5);

    expect(limitExemplarDensity(exemplars)).toEqual(exemplars);
  });

  it('resolves relative time ranges', () => {
    // Freeze "now" at the end of RANGE, so "now-8h" to "now" is the same window.
    jest.useFakeTimers({ now: END });
    const kept = limitExemplarDensity(spreadInSlices(...range(SLICE_COUNT)), {
      from: 'now-8h',
      to: 'now',
    });
    jest.useRealTimers();

    expect(kept).toHaveLength(SLICE_COUNT);
  });
});
