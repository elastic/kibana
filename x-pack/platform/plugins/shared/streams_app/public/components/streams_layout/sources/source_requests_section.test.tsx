/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  EMPTY_SOURCE_REQUESTS,
  EMPTY_SOURCE_STATS,
} from '../../../services/unit_stats_client/map_stats_response';
import type { SourceRequestsView } from '../../../services/unit_stats_client/types';
import { SourceRequestsPanel } from './source_requests_section';

// The chart needs the services of the page, and has tests of its own.
jest.mock('./source_requests_chart', () => ({
  SourceRequestsChart: () => <div data-test-subj="streamsSourceRequestsChart" />,
}));

const SERIES = {
  bucketMs: 60000,
  unit: '{request}',
  window: { start: '2026-10-19T11:45:00.000Z', end: '2026-10-19T12:00:00.000Z' },
  points: [
    {
      start: '2026-10-19T11:46:00.000Z',
      total: 50,
      failed: 0,
      authentication: 0,
      authorization: 0,
      throttled: 0,
    },
  ],
};
const none = { rate: 0, unit: '{request}', percentage: 0 };

const renderView = (
  requests: SourceRequestsView | undefined,
  { error, partial }: { error?: Error; partial?: string } = {}
) =>
  render(
    <SourceRequestsPanel
      value={
        requests && {
          status: 'ready',
          stats: { ...EMPTY_SOURCE_STATS, requests },
          ...(partial ? { error: { code: 'error', reason: partial } } : {}),
        }
      }
      error={error}
      showTimePicker={false}
    />
  );

const isShown = (testId: string) => screen.queryByTestId(testId) !== null;

describe('SourceRequestsPanel', () => {
  it('shows a spinner, and no error, until the first result arrives', () => {
    renderView(undefined);

    expect(isShown('streamsSourceRequestsLoading')).toBe(true);
    expect(isShown('streamsSourceRequestsError')).toBe(false);
  });

  it('says that it could not load when the request failed', () => {
    renderView(undefined, { error: new Error('Bad gateway') });

    const error = screen.getByTestId('streamsSourceRequestsError');
    expect(error.textContent).toContain('Could not load requests');
    expect(error.textContent).toContain('Bad gateway');
  });

  it('says there were no requests when the source had none', () => {
    renderView(EMPTY_SOURCE_REQUESTS);

    expect(screen.getByTestId('streamsSourceRequestsNoData').textContent).toBe(
      'No requests in this time range.'
    );
  });

  it('shows the rate and the chart, and says nothing failed, when every request was accepted', () => {
    renderView({
      rate: 0.5,
      failed: {
        total: none,
        authentication: none,
        authorization: none,
        throttled: none,
        breakdown: [],
      },
      series: SERIES,
    });

    expect(screen.getByTestId('streamsSourceRequestsRate').textContent).toContain('0.5');
    expect(isShown('streamsSourceRequestsChart')).toBe(true);
    expect(screen.getByTestId('streamsSourceRequestsNone').textContent).toBe(
      'No failed requests in this time range.'
    );
  });

  it('shows each class with failures, its cause, the other statuses and the chart', () => {
    const throttled = { rate: 0.2, unit: '{request}', percentage: 10 };
    renderView({
      rate: 2,
      failed: {
        total: { rate: 0.3, unit: '{request}', percentage: 15 },
        authentication: none,
        authorization: none,
        throttled,
        breakdown: [
          { statusCode: 429, ...throttled },
          { statusCode: 400, rate: 0.1, unit: '{request}', percentage: 5 },
        ],
      },
      series: SERIES,
    });

    expect(screen.getByTestId('streamsSourceRequestsFailedPercentage').textContent).toContain(
      '15%'
    );
    expect(screen.getByTestId('streamsSourceRequestsThrottledCause').textContent).toBe(
      'Requests are being throttled. The sender should retry later.'
    );
    expect(isShown('streamsSourceRequestsAuthentication')).toBe(false);
    expect(screen.getByTestId('streamsSourceRequestsOtherStatuses').textContent).toContain('400');
    expect(isShown('streamsSourceRequestsChart')).toBe(true);
  });

  it('keeps the chart that loaded next to the warning when part of the stats failed', () => {
    renderView(
      { ...EMPTY_SOURCE_REQUESTS, series: SERIES },
      { partial: 'The source requests query failed.' }
    );

    expect(isShown('streamsSourceRequestsPartialError')).toBe(true);
    expect(isShown('streamsSourceRequestsChart')).toBe(true);
    expect(isShown('streamsSourceRequestsNoData')).toBe(false);
  });
});
