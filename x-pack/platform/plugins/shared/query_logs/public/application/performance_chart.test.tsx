/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { QueryLogsSummary } from '../../common/types';
import { PerformanceChart } from './performance_chart';

jest.mock('@elastic/charts', () => ({
  ...jest.requireActual('@elastic/charts'),
  Chart: ({ children }: React.PropsWithChildren) => children,
  Settings: ({ ariaLabel }: { ariaLabel: string }) => <div role="img" aria-label={ariaLabel} />,
  Axis: ({ id, domain }: { id: string; domain?: { min: number; max: number } }) => (
    <div data-test-subj={id} data-min={domain?.min} data-max={domain?.max} />
  ),
  LineSeries: ({
    name,
    data,
    fit,
    timeZone,
  }: {
    name: string;
    data: unknown[];
    fit?: string;
    timeZone: string;
  }) => (
    <div data-test-subj={name} data-fit={fit} data-time-zone={timeZone}>
      {data.length}
    </div>
  ),
  BarSeries: ({
    name,
    data,
    yAccessors,
    stackAccessors,
  }: {
    name: string;
    data: Array<Record<string, number>>;
    yAccessors: string[];
    stackAccessors: string[];
  }) => (
    <div data-test-subj={name} data-stack={stackAccessors.join()}>
      {data.map((bucket) => bucket[yAccessors[0]]).join()}
    </div>
  ),
  Tooltip: ({ headerFormatter }: { headerFormatter: (header: { value: number }) => string }) => (
    <div>{[0, 60000, 120000].map((value) => headerFormatter({ value })).join(' / ')}</div>
  ),
}));

const summary: QueryLogsSummary = {
  from: 0,
  to: 180000,
  intervalMs: 60000,
  clusters: [],
  total: 12,
  problems: 5,
  failed: 4,
  timedOut: 2,
  partial: 1,
  hidden: 0,
  hiddenProblems: 0,
  slow: 0,
  median: 10,
  p95: 20,
  buckets: [
    { timestamp: 0, count: 10, problems: 3, median: 10, p95: 20 },
    { timestamp: 60000, count: 2, problems: 2, median: 10, p95: 20 },
    { timestamp: 120000, count: 0, problems: 0, median: null, p95: null },
  ],
};

describe('PerformanceChart', () => {
  it('anchors zero at the bottom only while the selection is empty', () => {
    const empty = {
      ...summary,
      total: 0,
      problems: 0,
      failed: 0,
      timedOut: 0,
      partial: 0,
      median: null,
      p95: null,
      buckets: summary.buckets.map(({ timestamp }) => ({
        timestamp,
        count: 0,
        problems: 0,
        median: null,
        p95: null,
      })),
    };
    const { rerender } = renderWithKibanaRenderContext(
      <PerformanceChart summary={empty} timeZone="UTC" />
    );
    expect(screen.getByTestId('volume')).toHaveAttribute('data-min', '0');
    expect(screen.getByTestId('volume')).toHaveAttribute('data-max', '1');
    expect(screen.getByTestId('Other queries')).toHaveTextContent(/^0,0,0$/);
    expect(screen.getByTestId('Problems')).toHaveTextContent(/^0,0,0$/);

    rerender(<PerformanceChart summary={summary} timeZone="UTC" />);
    expect(screen.getByTestId('volume')).not.toHaveAttribute('data-min');
    expect(screen.getByTestId('volume')).not.toHaveAttribute('data-max');
  });

  it('stacks deduplicated problems and remaining queries by timestamp', () => {
    renderWithKibanaRenderContext(<PerformanceChart summary={summary} timeZone="UTC" />);

    expect(screen.getByRole('img', { name: /problems and other queries/i })).toBeInTheDocument();
    const other = screen.getByTestId('Other queries');
    const problems = screen.getByTestId('Problems');
    expect(other).toHaveAttribute('data-stack', 'timestamp');
    expect(problems).toHaveAttribute('data-stack', 'timestamp');
    expect(other).toHaveTextContent(/^7,0,0$/);
    expect(problems).toHaveTextContent(/^3,2,0$/);
  });

  it('omits empty latency buckets but keeps them as gaps', () => {
    renderWithKibanaRenderContext(<PerformanceChart summary={summary} timeZone="UTC" />);

    for (const name of ['Median latency', 'p95 latency']) {
      expect(screen.getByTestId(name)).toHaveTextContent(/^2$/);
      expect(screen.getByTestId(name)).toHaveAttribute('data-fit', 'none');
    }
  });

  it.each([
    ['local', Intl.DateTimeFormat().resolvedOptions().timeZone],
    ['America/Denver', 'America/Denver'],
  ])('passes a real time zone to the chart for %s', (timeZone, expected) => {
    renderWithKibanaRenderContext(<PerformanceChart summary={summary} timeZone={timeZone} />);

    expect(screen.getByTestId('Median latency')).toHaveAttribute('data-time-zone', expected);
  });

  it('shows the original total in each tooltip, including empty buckets', () => {
    renderWithKibanaRenderContext(<PerformanceChart summary={summary} timeZone="UTC" />);

    expect(screen.getByText(/Total queries: 10.*Total queries: 2.*Total queries: 0/)).toBeVisible();
  });
});
