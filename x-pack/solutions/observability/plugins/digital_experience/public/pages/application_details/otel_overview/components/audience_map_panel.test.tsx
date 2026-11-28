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
import { AudienceMapPanel } from './audience_map_panel';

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

const stateOf = (props: EmbeddableProps): string => JSON.stringify(props.attributes.state);

const renderPanel = ({
  hasCountryData,
  lastReloadRequestTime,
}: { hasCountryData?: boolean; lastReloadRequestTime?: number } = {}) =>
  render(
    <EuiProvider>
      <AudienceMapPanel
        serviceName="shop"
        hasCountryData={hasCountryData}
        lastReloadRequestTime={lastReloadRequestTime}
      />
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

describe('AudienceMapPanel', () => {
  it("maps LCP by country by default, over the Overview's range, query, environment and filters", () => {
    renderPanel({ hasCountryData: true });

    const props = lastProps();
    expect(props.timeRange).toEqual({ from: 'now-24h', to: 'now' });
    expect(props.query).toEqual({ language: 'kuery', query: 'user.id : "u-1"' });
    expect(props.withDefaultActions).toBe(true);
    expect(stateOf(props)).toContain('== \\"lcp\\"');
    expect(stateOf(props)).toContain('production');
    expect(stateOf(props)).toContain('filter_browser IN (\\"Chrome\\")');
  });

  it('is a region map of the world countries', () => {
    renderPanel({ hasCountryData: true });

    const { attributes } = lastProps();
    expect(attributes.visualizationType).toBe('lnsChoropleth');
    expect(attributes.state.visualization).toMatchObject({
      emsLayerId: 'world_countries',
      emsField: 'iso2',
    });
  });

  it('maps the vital picked, and keeps it for the next visit', () => {
    const { unmount } = renderPanel({ hasCountryData: true });

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewAudienceMap-inp'));
    expect(stateOf(lastProps())).toContain('== \\"inp\\"');
    unmount();

    renderPanel({ hasCountryData: true });
    expect(stateOf(lastProps())).toContain('== \\"inp\\"');
  });

  it("reloads the map when the Overview's Refresh is clicked", () => {
    renderPanel({ hasCountryData: true, lastReloadRequestTime: 1234 });

    expect(lastProps().lastReloadRequestTime).toBe(1234);
  });

  it('draws the map while it is not known whether there are countries', () => {
    renderPanel({ hasCountryData: undefined });

    expect(screen.getByTestId('lensEmbeddable')).toBeInTheDocument();
  });

  it('explains where the country comes from, instead of an empty map, when there is none', () => {
    renderPanel({ hasCountryData: false });

    expect(screen.queryByTestId('lensEmbeddable')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewAudienceMapEmpty')).toHaveTextContent(
      'GeoIP'
    );
    expect(
      screen.queryByTestId('digitalExperienceOverviewAudienceMap-inp')
    ).not.toBeInTheDocument();
  });

  it('is left out where Lens is disabled', () => {
    jest
      .mocked(useKibanaServices)
      .mockReturnValue({} as unknown as ReturnType<typeof useKibanaServices>);

    renderPanel({ hasCountryData: true });

    expect(screen.queryByTestId('digitalExperienceOverviewAudienceMap')).not.toBeInTheDocument();
  });
});
