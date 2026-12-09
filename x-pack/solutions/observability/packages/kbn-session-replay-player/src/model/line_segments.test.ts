/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayMarker, ReplayMarkerStyles } from '../types';
import { layoutLineSegments } from './line_segments';

const START = 1_000;
const page = (id: string, offsetMs: number): ReplayMarker => ({
  id,
  kind: 'navigation',
  timestamp: START + offsetMs,
  label: id,
});

/** 10 seconds over 1,000px: a pixel is 10ms. */
const layout = (markers: ReplayMarker[], styles?: ReplayMarkerStyles) =>
  layoutLineSegments(markers, {
    startTimestamp: START,
    endTimestamp: START + 10_000,
    widthPx: 1_000,
    styles,
  });

const SPLIT: ReplayMarkerStyles = { navigation: { splitsLine: true, palette: ['red', 'blue'] } };

describe('layoutLineSegments', () => {
  it('leaves the line whole when no kind splits it', () => {
    expect(layout([page('a', 0), page('b', 5_000)])).toEqual({ segments: [], breaks: [] });
    expect(layout([], SPLIT)).toEqual({ segments: [], breaks: [] });
  });

  it('runs each segment to the next marker, and the last to the end', () => {
    const { segments } = layout([page('a', 0), page('b', 4_000), page('c', 7_000)], SPLIT);

    expect(segments.map(({ id, startPx, endPx, color }) => [id, startPx, endPx, color])).toEqual([
      ['a', 0, 400, 'red'],
      ['b', 400, 700, 'blue'],
      ['c', 700, 1_000, 'red'],
    ]);
  });

  it('gives the stretch before the first marker no colour of its own', () => {
    const { segments } = layout([page('a', 2_000)], SPLIT);

    expect(segments.map(({ id, startPx, endPx, color }) => [id, startPx, endPx, color])).toEqual([
      ['before-first', 0, 200, undefined],
      ['a', 200, 1_000, 'red'],
    ]);
  });

  it('divides the line at every marker, however close they are', () => {
    const { segments } = layout([page('a', 0), page('b', 20), page('c', 30)], SPLIT);

    expect(segments.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('only divides the line at the kinds that split it', () => {
    const click: ReplayMarker = { id: 'click', kind: 'click', timestamp: START + 5_000, label: '' };

    const { segments } = layout([page('a', 0), click], SPLIT);

    expect(segments.map(({ id }) => id)).toEqual(['a']);
  });

  describe('breaks', () => {
    const withOffset = (breakOffsetPx?: number): ReplayMarkerStyles => ({
      navigation: { splitsLine: true, breakOffsetPx },
    });

    it('leave no gap when the offset is 0', () => {
      expect(layout([page('a', 0), page('b', 5_000)], withOffset(0)).breaks).toEqual([]);
    });

    it('cut 1px from each side by default', () => {
      const { breaks } = layout([page('a', 0), page('b', 5_000)], withOffset());
      expect(breaks.map(({ halfWidthPx }) => halfWidthPx)).toEqual([1]);
    });

    it('reach the offset to each side of every marker but one at the very start', () => {
      const { breaks } = layout([page('a', 0), page('b', 4_000), page('c', 7_000)], withOffset(2));

      expect(breaks).toEqual([
        { id: 'b', positionPx: 400, halfWidthPx: 2 },
        { id: 'c', positionPx: 700, halfWidthPx: 2 },
      ]);
    });

    it('leave out a break that would leave almost none of a segment', () => {
      const { breaks } = layout(
        [page('a', 2_000), page('b', 2_040), page('c', 5_000)],
        withOffset(2)
      );

      expect(breaks.map(({ id }) => id)).toEqual(['a', 'c']);
    });

    it('leave out a break right at the end of the line', () => {
      const { breaks } = layout([page('a', 0), page('b', 9_990)], withOffset(2));

      expect(breaks).toEqual([]);
    });

    it('ignore a negative offset', () => {
      expect(layout([page('a', 0), page('b', 5_000)], withOffset(-3)).breaks).toEqual([]);
    });
  });
});
