/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TimeRangeSelector } from './time_range_selector';
import {
  ENTITY_ANALYTICS_TIME_RANGE_STORAGE_KEY,
  useEntityAnalyticsTimeRange,
} from './use_entity_analytics_time_range';

const mockSessionStorage = new Map<string, unknown>();
jest.mock('../../../common/lib/kibana', () => ({
  useKibana: () => ({
    services: {
      sessionStorage: {
        get: (key: string) => mockSessionStorage.get(key),
        set: (key: string, value: unknown) => mockSessionStorage.set(key, value),
      },
    },
  }),
}));

const Harness = () => {
  const { timeRange, setTimeRange } = useEntityAnalyticsTimeRange();
  return (
    <TimeRangeSelector timeRange={timeRange} onTimeRangeChange={setTimeRange} />
  );
};

const renderPage = (initialUrl = '/overview') => {
  const history = createMemoryHistory({ initialEntries: [initialUrl] });
  const view = render(
    <Router history={history}>
      <Harness />
    </Router>
  );
  return { history, ...view };
};

const selectedRange = () =>
  (['24h', '7d', '30d'] as const).find(
    (range) => screen.getByTestId(`eaTimeRange-${range}`).getAttribute('aria-pressed') === 'true'
  );

describe('Entity Analytics time range', () => {
  beforeEach(() => mockSessionStorage.clear());

  it('defaults to the last 24h without touching the URL', () => {
    const { history } = renderPage();

    expect(selectedRange()).toBe('24h');
    expect(history.location.search).toBe('');
  });

  it('switching the range updates the URL and the selection', () => {
    const { history } = renderPage();

    fireEvent.click(screen.getByTestId('eaTimeRange-7d'));

    expect(new URLSearchParams(history.location.search).get('eaTimeRange')).toBe('7d');
    expect(selectedRange()).toBe('7d');
  });

  it('restores the range from a shared link', () => {
    renderPage('/overview?eaTimeRange=30d');

    expect(selectedRange()).toBe('30d');
  });

  it('falls back to 24h when the URL param is invalid and nothing is stored', () => {
    renderPage('/overview?eaTimeRange=90d');

    expect(selectedRange()).toBe('24h');
  });

  it('restores the last chosen range when navigating without the param', () => {
    const first = renderPage();
    fireEvent.click(screen.getByTestId('eaTimeRange-7d'));
    first.unmount();

    const { history } = renderPage('/entities');

    expect(selectedRange()).toBe('7d');
    expect(new URLSearchParams(history.location.search).get('eaTimeRange')).toBe('7d');
    expect(history.length).toBe(1);
  });

  it('Back returns to the entry without a range instead of restoring the stored one', () => {
    const { history } = renderPage();
    fireEvent.click(screen.getByTestId('eaTimeRange-7d'));

    act(() => history.goBack());

    expect(history.location.search).toBe('');
    expect(selectedRange()).toBe('24h');
  });

  it('keeps the range shown after Back for the next page opened without one', () => {
    const first = renderPage();
    fireEvent.click(screen.getByTestId('eaTimeRange-7d'));
    act(() => first.history.goBack());
    first.unmount();

    renderPage('/entities');

    expect(selectedRange()).toBe('24h');
  });

  it('prefers the URL over the stored range', () => {
    mockSessionStorage.set(ENTITY_ANALYTICS_TIME_RANGE_STORAGE_KEY, '7d');

    renderPage('/overview?eaTimeRange=30d');

    expect(selectedRange()).toBe('30d');
  });
});
