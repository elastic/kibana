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
import { useEnvironment } from '../../../../hooks/use_environment';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { VitalsTrendPanel } from './vitals_trend_panel';
import { useIndices } from '../../../../hooks/use_indices';
import { LOCAL_INDICES, resolveIndices } from '../../../../../common/indices';

jest.mock('../../../../hooks/use_indices');
jest.mock('../../../../hooks/use_environment');
jest.mock('../../../../hooks/use_kibana_services');
jest.mock('../../../../hooks/use_overview_filters');
jest.mock('../../../../hooks/use_overview_search');
jest.mock('../../../../hooks/use_time_range');

interface EmbeddableProps {
  attributes: LensAttributes;
  timeRange: { from: string; to: string };
  query: { language: string; query: string };
  lastReloadRequestTime?: number;
  withDefaultActions?: boolean;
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

const queryOf = (props: EmbeddableProps): string => JSON.stringify(props.attributes.state);

const renderPanel = (lastReloadRequestTime?: number) =>
  render(
    <EuiProvider>
      <VitalsTrendPanel serviceName="shop" lastReloadRequestTime={lastReloadRequestTime} />
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  window.localStorage.clear();
  jest.mocked(useKibanaServices).mockReturnValue({
    lens: { EmbeddableComponent },
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
  jest.mocked(useOverviewFilters).mockReturnValue({
    filters: { browser: [{ value: 'Chrome', exclude: false }] },
  } as unknown as ReturnType<typeof useOverviewFilters>);
  jest.mocked(useOverviewKuery).mockReturnValue({ kuery: 'user.id : "u-1"', setKuery: jest.fn() });
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-24h', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
});

describe('VitalsTrendPanel', () => {
  it('starts short-range event queries without waiting for the Overview', () => {
    jest.mocked(useOverviewKuery).mockReturnValue({ kuery: '', setKuery: jest.fn() });
    render(
      <EuiProvider>
        <VitalsTrendPanel serviceName="shop" isSourceLoading />
      </EuiProvider>
    );
    expect(queryOf(lastProps())).toContain(`FROM ${LOCAL_INDICES.logs}`);
  });

  it.each([
    ['now-24h', ''],
    ['now-90d', 'user.id : "u-1"'],
  ])('ignores a stale summary scope after switching to %s with KQL "%s"', (rangeFrom, kuery) => {
    jest.mocked(useOverviewKuery).mockReturnValue({ kuery, setKuery: jest.fn() });
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom, rangeTo: 'now' },
      isTimeRangeInUrl: true,
      setTimeRange: jest.fn(),
    });
    const summariesQuery = { term: { 'service.name': 'shop' } };
    render(
      <EuiProvider>
        <VitalsTrendPanel serviceName="shop" summariesQuery={summariesQuery} />
      </EuiProvider>
    );
    expect(queryOf(lastProps())).toContain(`FROM ${LOCAL_INDICES.logs}`);
    expect(lastProps().attributes.state.filters).toHaveLength(0);
    expect(screen.queryByText(/Estimated from session start times/)).not.toBeInTheDocument();
  });

  it('waits for the source and scopes the selected histogram to the same sessions in Lens', () => {
    jest.mocked(useOverviewKuery).mockReturnValue({ kuery: '', setKuery: jest.fn() });
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom: 'now-90d', rangeTo: 'now' },
      isTimeRangeInUrl: true,
      setTimeRange: jest.fn(),
    });
    const summariesQuery = {
      bool: {
        filter: [
          { term: { 'service.name': 'shop' } },
          { terms: { 'user_agent.name': ['Chrome'] } },
        ],
      },
    };
    const panel = (pending: boolean) => (
      <EuiProvider>
        <VitalsTrendPanel
          serviceName="shop"
          isSourceLoading={pending}
          summariesQuery={summariesQuery}
        />
      </EuiProvider>
    );
    const { rerender } = render(panel(true));
    expect(EmbeddableComponent).not.toHaveBeenCalled();
    rerender(panel(false));
    expect(queryOf(lastProps())).toContain(`FROM ${LOCAL_INDICES.browserSessions}`);
    expect(queryOf(lastProps())).toContain('PERCENTILE(web_vital_histograms.lcp::tdigest, 75)');
    expect(queryOf(lastProps())).toContain('BUCKET(start_time,');
    expect(queryOf(lastProps())).toContain('start_time >= TO_DATETIME(?_tstart)');
    expect(queryOf(lastProps())).toContain('start_time <= TO_DATETIME(?_tend)');
    expect(queryOf(lastProps())).toContain(JSON.stringify(summariesQuery));
    expect(screen.getByText(/Estimated from session start times/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewVitalTrend-cls'));
    expect(queryOf(lastProps())).toContain('PERCENTILE(web_vital_histograms.cls::tdigest, 75)');
    expect(queryOf(lastProps())).not.toContain('web_vital_histograms.lcp');
  });

  it("charts LCP by default, over the Overview's range, query, environment and filters", () => {
    renderPanel();

    const props = lastProps();
    expect(props.timeRange).toEqual({ from: 'now-24h', to: 'now' });
    expect(props.query).toEqual({ language: 'kuery', query: 'user.id : "u-1"' });
    expect(props.withDefaultActions).toBe(true);
    expect(queryOf(props)).toContain('== \\"lcp\\"');
    expect(queryOf(props)).toContain('production');
    expect(queryOf(props)).toContain('filter_browser IN (\\"Chrome\\")');
  });

  it('charts the remote clusters selected in the settings with this one', () => {
    jest.mocked(useIndices).mockReturnValue({
      indices: resolveIndices(['eu-west']),
      isLoading: false,
      isCrossProjectSearch: false,
    });

    renderPanel();

    expect(queryOf(lastProps())).toContain('FROM logs-*.otel-*,eu-west:logs-*.otel-*');
  });

  it('waits for the indices instead of charting this cluster alone', () => {
    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: true, isCrossProjectSearch: false });

    renderPanel();

    expect(EmbeddableComponent).not.toHaveBeenCalled();
  });

  it('charts the vital picked, and keeps it for the next visit', () => {
    const { unmount } = renderPanel();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewVitalTrend-inp'));
    expect(queryOf(lastProps())).toContain('== \\"inp\\"');
    unmount();

    renderPanel();
    expect(queryOf(lastProps())).toContain('== \\"inp\\"');
  });

  it("reloads the chart when the Overview's Refresh is clicked", () => {
    renderPanel(1234);

    expect(lastProps().lastReloadRequestTime).toBe(1234);
  });

  it('is left out where Lens is disabled', () => {
    jest
      .mocked(useKibanaServices)
      .mockReturnValue({} as unknown as ReturnType<typeof useKibanaServices>);

    renderPanel();

    expect(screen.queryByTestId('digitalExperienceOverviewVitalTrend')).not.toBeInTheDocument();
  });
});
