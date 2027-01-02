/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { InvestigationSeverityBucket } from '../../../common';
import {
  InvestigationsHeatmap,
  toCellFilter,
  toHeatmapGrid,
  toShadeIndex,
} from './investigations_heatmap';

const mockUseSeverityBuckets = jest.fn();

jest.mock('./use_severity_buckets', () => ({
  ...jest.requireActual('./use_severity_buckets'),
  useSeverityBuckets: () => mockUseSeverityBuckets(),
}));

const counts = (critical: number, low = 0) => ({ low, medium: 0, high: 0, critical });

const RANGE_END = '2026-12-23T10:17:00.000Z';
const buckets: InvestigationSeverityBucket[] = [
  { start: '2026-12-21T10:17:00.000Z', counts: counts(0, 1) },
  { start: '2026-12-21T11:17:00.000Z', counts: counts(2) },
  { start: '2026-12-21T12:17:00.000Z', counts: counts(3) },
];

describe('toHeatmapGrid', () => {
  it('keeps each severity row in bucket order and reports the largest cell and the total', () => {
    expect(toHeatmapGrid(buckets)).toEqual({
      counts: { critical: [0, 2, 3], high: [0, 0, 0], medium: [0, 0, 0], low: [1, 0, 0] },
      maxCount: 3,
      total: 6,
    });
  });
});

describe('toShadeIndex', () => {
  it('maps a count to its share of the largest cell', () => {
    expect([1, 2, 3, 4].map((count) => toShadeIndex(count, 4, 4))).toEqual([0, 1, 2, 3]);
  });
});

describe('toCellFilter', () => {
  it('ends a bucket 1 ms before the next one starts', () => {
    expect(toCellFilter(buckets, 0, 'critical', RANGE_END)).toEqual({
      severity: 'critical',
      createdAfter: '2026-12-21T10:17:00.000Z',
      createdBefore: '2026-12-21T11:16:59.999Z',
    });
  });

  it('ends the last bucket at the range end', () => {
    expect(toCellFilter(buckets, 2, 'low', RANGE_END)).toEqual({
      severity: 'low',
      createdAfter: '2026-12-21T12:17:00.000Z',
      createdBefore: RANGE_END,
    });
  });
});

describe('InvestigationsHeatmap', () => {
  it('reports the severity and range of the clicked cell', () => {
    mockUseSeverityBuckets.mockReturnValue({ data: { buckets }, isError: false });
    const onCellClick = jest.fn();

    render(
      <InvestigationsHeatmap
        filters={{
          query: '',
          statuses: [],
          severities: [],
          assignees: [],
          createdAfter: buckets[0].start,
          createdBefore: RANGE_END,
        }}
        onCellClick={onCellClick}
      />
    );

    const [firstCriticalCell] = screen.getAllByTestId('investigationsHeatmapCell');
    fireEvent.click(firstCriticalCell);

    expect(onCellClick).toHaveBeenCalledWith({
      severity: 'critical',
      createdAfter: '2026-12-21T11:17:00.000Z',
      createdBefore: '2026-12-21T12:16:59.999Z',
    });
  });
});
