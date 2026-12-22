/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import type { ApplicationTrendSourceResponse } from '../../../../../common/types/overview';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { SessionsTrend } from './sessions_trend_chart';
import { useIndices } from '../../../../hooks/use_indices';
import { LOCAL_INDICES } from '../../../../../common/indices';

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

const renderPanel = (lastReloadRequestTime?: number) =>
  render(
    <EuiProvider>
      <SessionsTrend
        serviceName="shop"
        source={{ summariesQuery: null }}
        lastReloadRequestTime={lastReloadRequestTime}
      />
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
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

describe('SessionsTrend', () => {
  it('waits for the wide-range source and uses the Overview scope for estimated sessions', () => {
    jest.mocked(useOverviewKuery).mockReturnValue({ kuery: '', setKuery: jest.fn() });
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom: 'now-90d', rangeTo: 'now' },
      isTimeRangeInUrl: true,
      setTimeRange: jest.fn(),
    });
    const summariesQuery: ApplicationTrendSourceResponse['summariesQuery'] = {
      bool: {
        filter: [
          { term: { 'service.name': 'shop' } },
          { term: { environment: 'production' } },
          { terms: { 'user_agent.browser': ['Chrome'] } },
        ],
      },
    };
    const panel = (source?: ApplicationTrendSourceResponse) => (
      <EuiProvider>
        <SessionsTrend serviceName="shop" source={source} />
      </EuiProvider>
    );
    const { rerender } = render(panel());
    expect(EmbeddableComponent).not.toHaveBeenCalled();

    rerender(panel({ summariesQuery }));
    const { attributes, timeRange } = lastProps();
    expect(timeRange).toEqual({ from: 'now-90d', to: 'now' });
    const [layer] = Object.values(attributes.state.datasourceStates.textBased?.layers ?? {});
    expect(layer.query?.esql).toContain(`FROM ${LOCAL_INDICES.browserSessions}`);
    expect(layer.timeField).toBeUndefined();
    expect(JSON.stringify(attributes.state.filters)).toContain(JSON.stringify(summariesQuery));
    expect(screen.getByText('Sessions (estimated)')).toBeInTheDocument();

    rerender(panel({ summariesQuery: null }));
    const raw = lastProps().attributes.state;
    expect(JSON.stringify(raw)).toContain(`FROM ${LOCAL_INDICES.telemetryLogs}`);
    expect(raw.filters).toEqual([]);
    expect(screen.getByText('Sessions')).toBeInTheDocument();
  });

  it.each([
    ['now-24h', ''],
    ['now-90d', 'user.id : "u-1"'],
  ])('starts raw queries immediately for %s with KQL "%s"', (rangeFrom, kuery) => {
    jest.mocked(useOverviewKuery).mockReturnValue({ kuery, setKuery: jest.fn() });
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom, rangeTo: 'now' },
      isTimeRangeInUrl: true,
      setTimeRange: jest.fn(),
    });
    renderPanel();
    expect(JSON.stringify(lastProps().attributes.state)).toContain(
      `FROM ${LOCAL_INDICES.telemetryLogs}`
    );
    expect(lastProps().query.query).toBe(kuery);
  });

  it("charts the sessions over the Overview's range, query, environment and filters", () => {
    renderPanel();

    const props = lastProps();
    const state = JSON.stringify(props.attributes.state);
    expect(props.timeRange).toEqual({ from: 'now-24h', to: 'now' });
    expect(props.query).toEqual({ language: 'kuery', query: 'user.id : "u-1"' });
    expect(props.withDefaultActions).toBe(true);
    expect(state).toContain('COUNT_DISTINCT(session_id)');
    expect(state).toContain('production');
    expect(state).toContain('filter_browser IN (\\"Chrome\\")');
  });

  it('draws the axis with one decimal, so 1,500 is not a second 2k', () => {
    renderPanel();

    expect(JSON.stringify(lastProps().attributes.state)).toContain('"decimals":1');
  });

  it('keeps the buckets at the edges of the range, which the newest sessions fall in', () => {
    renderPanel();

    expect(JSON.stringify(lastProps().attributes.state.datasourceStates.textBased)).toContain(
      '"dropPartials":false'
    );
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

    expect(screen.queryByTestId('digitalExperienceOverviewSessionsTrend')).not.toBeInTheDocument();
  });
});
