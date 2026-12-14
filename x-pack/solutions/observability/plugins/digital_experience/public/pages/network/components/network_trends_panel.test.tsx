/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { useEnvironment } from '../../../hooks/use_environment';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useProjectRouting } from '../../../hooks/use_project_routing';
import { useTimeRange } from '../../../hooks/use_time_range';
import { NetworkTrendsPanel } from './network_trends_panel';

jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_kibana_services');
jest.mock('../../../hooks/use_project_routing');
jest.mock('../../../hooks/use_time_range');

interface EmbeddableProps {
  attributes: LensAttributes;
  timeRange: { from: string; to: string };
  projectRouting?: unknown;
  query: { language: string; query: string };
  lastReloadRequestTime?: number;
  withDefaultActions?: boolean;
  onBrushEnd?: (event: { range: number[]; preventDefault: () => void }) => void;
}

const EmbeddableComponent = jest.fn((_props: EmbeddableProps) => (
  <div data-test-subj="lensEmbeddable" />
));

const lastProps = (): EmbeddableProps => {
  const [props] = EmbeddableComponent.mock.calls.at(-1) ?? [];
  if (!props) {
    throw new Error('The Lens embeddable did not render');
  }
  return props;
};

const stateOf = (props: EmbeddableProps): string => JSON.stringify(props.attributes.state);

const setTimeRange = jest.fn();

const renderPanel = (lastReloadRequestTime?: number) =>
  render(
    <EuiProvider>
      <NetworkTrendsPanel serviceName="shop" lastReloadRequestTime={lastReloadRequestTime} />
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  jest.mocked(useKibanaServices).mockReturnValue({
    lens: { EmbeddableComponent },
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
  jest.mocked(useProjectRouting).mockReturnValue(undefined);
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-24h', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange,
  });
});

describe('NetworkTrendsPanel', () => {
  it("charts the latency by default, over the tab's range, application and environment", () => {
    renderPanel();

    const props = lastProps();
    expect(props.timeRange).toEqual({ from: 'now-24h', to: 'now' });
    expect(props.withDefaultActions).toBe(true);
    expect(stateOf(props)).toContain('PERCENTILE(duration, 95)');
    expect(stateOf(props)).toContain('resource.attributes.service.name == \\"shop\\"');
    expect(stateOf(props)).toContain('production');
    expect(screen.getByText('Request latency')).toBeInTheDocument();
  });

  it('updates the Lens query when filters change and keeps them across trends', () => {
    const { rerender } = renderPanel();
    rerender(
      <EuiProvider>
        <NetworkTrendsPanel
          serviceName="shop"
          filters={{ method: [{ value: 'GET', exclude: false }] }}
        />
      </EuiProvider>
    );
    const condition = 'attributes.http.request.method IN (\\"GET\\")';
    expect(stateOf(lastProps())).toContain(condition);
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-failureRate'));
    expect(stateOf(lastProps())).toContain(condition);
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-status'));
    expect(stateOf(lastProps())).toContain(condition);
  });

  it('charts the trend picked, and keeps it for the next visit', () => {
    const { unmount } = renderPanel();

    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-failureRate'));
    expect(stateOf(lastProps())).toContain('failure_rate');
    expect(screen.getByText('Failed requests')).toBeInTheDocument();
    unmount();

    renderPanel();
    expect(stateOf(lastProps())).toContain('failure_rate');
  });

  it('charts the response statuses, and says what the chart counts', () => {
    renderPanel();

    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-status'));

    expect(stateOf(lastProps())).toContain('server_error');
    expect(screen.getByText('Requests by response status')).toBeInTheDocument();
    expect(screen.getByText(/by the class of their response status/)).toBeInTheDocument();
  });

  it('shows the description of the trend picked and keeps the others out of sight, in the same space', () => {
    renderPanel();
    const latency = screen.getByText(/median, 95th percentile and average duration/);
    const failureRate = screen.getByText(/The share of the HTTP requests that failed/);

    expect(latency).toBeVisible();
    expect(failureRate).not.toBeVisible();

    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-failureRate'));

    expect(latency).not.toBeVisible();
    expect(failureRate).toBeVisible();
    // They sit in one grid cell, so the tallest sets the height whichever is shown
    expect(latency.parentElement).toHaveStyle({ display: 'grid' });
    expect(latency.parentElement).toBe(failureRate.parentElement);
  });

  it("selects the range dragged over the chart as the tab's range, not Lens's global one", () => {
    renderPanel();
    const preventDefault = jest.fn();

    lastProps().onBrushEnd?.({
      range: [Date.UTC(2021, 0, 18, 12), Date.UTC(2021, 0, 18, 13)],
      preventDefault,
    });

    expect(setTimeRange).toHaveBeenCalledWith({
      rangeFrom: '2021-01-18T12:00:00.000Z',
      rangeTo: '2021-01-18T13:00:00.000Z',
    });
    expect(preventDefault).toHaveBeenCalled();
  });

  it("reloads the chart when the tab's Refresh is clicked", () => {
    renderPanel(1234);

    expect(lastProps().lastReloadRequestTime).toBe(1234);
  });

  it('charts the queries it is given instead of the browser ones', () => {
    render(
      <EuiProvider>
        <NetworkTrendsPanel
          serviceName="shop"
          queries={{
            latency: 'FROM mobile-latency',
            failureRate: 'FROM mobile-rate',
            status: 'FROM mobile-status',
          }}
        />
      </EuiProvider>
    );

    expect(stateOf(lastProps())).toContain('FROM mobile-latency');
    expect(stateOf(lastProps())).not.toContain('PERCENTILE(duration, 95)');
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-failureRate'));
    expect(stateOf(lastProps())).toContain('FROM mobile-rate');
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkTrend-status'));
    expect(stateOf(lastProps())).toContain('FROM mobile-status');
  });

  it("routes the chart's query to the space's projects, as the tables are", () => {
    jest.mocked(useProjectRouting).mockReturnValue('_alias:*' as never);
    renderPanel();

    expect(lastProps().projectRouting).toBe('_alias:*');
  });

  it('gives Lens the KQL query it is given, or none', () => {
    renderPanel();
    expect(lastProps().query).toEqual({ language: 'kuery', query: '' });

    render(
      <EuiProvider>
        <NetworkTrendsPanel serviceName="shop" kuery='host : "api.example.com"' />
      </EuiProvider>
    );
    expect(lastProps().query).toEqual({ language: 'kuery', query: 'host : "api.example.com"' });
  });

  it('is left out where Lens is disabled', () => {
    jest
      .mocked(useKibanaServices)
      .mockReturnValue({} as unknown as ReturnType<typeof useKibanaServices>);

    renderPanel();

    expect(screen.queryByTestId('digitalExperienceNetworkTrends')).not.toBeInTheDocument();
  });
});
