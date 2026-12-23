/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { InvestigationSeverityBucket } from '../../../common';
import { InvestigationsHeatmap, toCellFilter, toHeatmapData } from './investigations_heatmap';

interface MockSettingsProps {
  onElementClick: (events: unknown[]) => void;
}

const mockSettingsProps = jest.fn<void, [MockSettingsProps]>();

jest.mock('@elastic/charts', () => ({
  ...jest.requireActual('@elastic/charts'),
  Chart: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Settings: (props: MockSettingsProps) => {
    mockSettingsProps(props);
    return null;
  },
  Heatmap: () => null,
}));

const mockUseSeverityBuckets = jest.fn();

jest.mock('./use_severity_buckets', () => ({
  ...jest.requireActual('./use_severity_buckets'),
  useSeverityBuckets: () => mockUseSeverityBuckets(),
}));

const counts = (critical: number, low = 0) => ({ low, medium: 0, high: 0, critical });

const RANGE_END = '2026-12-23T10:17:00.000Z';
const buckets: InvestigationSeverityBucket[] = [
  { start: '2026-12-21T10:17:00.000Z', counts: counts(2, 1) },
  { start: '2026-12-21T11:17:00.000Z', counts: counts(0) },
  { start: '2026-12-21T12:17:00.000Z', counts: counts(3) },
];

describe('toHeatmapData', () => {
  it('emits one cell per bucket and severity, keyed by the bucket start, in severity order', () => {
    expect(toHeatmapData(buckets.slice(0, 2))).toEqual([
      { x: buckets[0].start, y: 'critical', value: 2 },
      { x: buckets[0].start, y: 'high', value: null },
      { x: buckets[0].start, y: 'medium', value: null },
      { x: buckets[0].start, y: 'low', value: 1 },
      { x: buckets[1].start, y: 'critical', value: null },
      { x: buckets[1].start, y: 'high', value: null },
      { x: buckets[1].start, y: 'medium', value: null },
      { x: buckets[1].start, y: 'low', value: null },
    ]);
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
      <KibanaContextProvider services={{ uiSettings: { get: () => 'UTC' } }}>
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
      </KibanaContextProvider>
    );

    const [[{ onElementClick }]] = mockSettingsProps.mock.calls;
    onElementClick([
      [
        { yIndex: 0, datum: { x: buckets[1].start, y: 'high', value: 1, originalIndex: 5 } },
        { specId: 'investigationsHeatmap', key: 'investigationsHeatmap' },
      ],
    ]);

    expect(onCellClick).toHaveBeenCalledWith({
      severity: 'high',
      createdAfter: '2026-12-21T11:17:00.000Z',
      createdBefore: '2026-12-21T12:16:59.999Z',
    });
  });
});
