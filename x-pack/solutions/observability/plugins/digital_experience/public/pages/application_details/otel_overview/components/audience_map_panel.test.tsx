/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider, useResizeObserver } from '@elastic/eui';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import type { Breakdowns } from '../../../../../common/types/usage';
import { AudienceMapPanel } from './audience_map_panel';
import { useIndices } from '../../../../hooks/use_indices';
import { LOCAL_INDICES } from '../../../../../common/indices';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useResizeObserver: jest.fn(),
}));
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

const stateOf = (props: EmbeddableProps): string => JSON.stringify(props.attributes.state);

const country = (name: string, pageLoads: number) => ({
  name,
  pageLoads,
  lcpP75Ms: null,
  inpP75Ms: null,
  jsErrors: null,
});

const COUNTRIES: Breakdowns['countries'] = [country('DE', 30), country('FR', 10)];

const sessionsHref = jest.fn((query: Record<string, unknown>) => {
  return `/sessions?${new URLSearchParams(query as never)}`;
});
const onSelectFilter = jest.fn();
const onRetryUsage = jest.fn();

const renderPanel = ({
  hasCountryData,
  countries = COUNTRIES,
  regions,
  cities,
  isUsageLoading = false,
  usageError,
  lastReloadRequestTime,
  summariesQuery = null,
}: {
  hasCountryData?: boolean;
  countries?: Breakdowns['countries'];
  regions?: Breakdowns['regions'];
  cities?: Breakdowns['cities'];
  isUsageLoading?: boolean;
  usageError?: Error;
  lastReloadRequestTime?: number;
  summariesQuery?: estypes.QueryDslQueryContainer | null;
} = {}) =>
  render(
    <EuiProvider>
      <AudienceMapPanel
        serviceName="shop"
        hasCountryData={hasCountryData}
        countries={countries}
        regions={regions}
        cities={cities}
        totalPageLoads={40}
        isUsageLoading={isUsageLoading}
        usageError={usageError}
        onRetryUsage={onRetryUsage}
        sessionsHref={sessionsHref}
        onSelectFilter={onSelectFilter}
        lastReloadRequestTime={lastReloadRequestTime}
        summariesQuery={summariesQuery}
      />
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useResizeObserver).mockReturnValue({ width: 0, height: 0 });
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  window.localStorage.clear();
  jest.mocked(useKibanaServices).mockReturnValue({
    lens: { EmbeddableComponent },
    uiSettings: createUiSettingsMock(),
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

  it('maps the p75 of the session summaries the usage read, merging their histograms', () => {
    const summariesQuery = { bool: { filter: [{ term: { 'service.name': 'shop' } }] } };
    renderPanel({ hasCountryData: true, summariesQuery });

    const { attributes } = lastProps();
    const state = stateOf(lastProps());
    expect(attributes.visualizationType).toBe('lnsChoropleth');
    expect(state).toContain('FROM digital-experience-sessions-browser-*');
    expect(state).toContain('PERCENTILE(web_vital_histograms.lcp::tdigest, 75)');
    expect(state).not.toContain('FROM logs-');
    // The range comes from Lens's time range, so the map follows any time picker it is opened in,
    // and the usage's query scopes the application.
    expect(state).toContain(
      'start_time <= TO_DATETIME(?_tend) AND end_time >= TO_DATETIME(?_tstart)'
    );
    expect(JSON.stringify(attributes.state.filters)).toContain('"service.name":"shop"');
    expect(JSON.stringify(attributes.state.filters)).not.toContain('start_time');
  });

  it('waits for the usage, which tells whether the map reads the summaries or the events', () => {
    renderPanel({ hasCountryData: true, isUsageLoading: true });

    expect(screen.getByTestId('digitalExperienceOverviewAudienceMapLoading')).toBeInTheDocument();
    expect(EmbeddableComponent).not.toHaveBeenCalled();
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

  it('shows the map first, and the list once the list is picked, and keeps the pick', () => {
    const { unmount } = renderPanel({ hasCountryData: true });
    expect(screen.getByTestId('lensEmbeddable')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewCountries')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewAudienceMapView-list'));
    expect(screen.queryByTestId('lensEmbeddable')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
    // The vital shades the map only.
    expect(
      screen.queryByTestId('digitalExperienceOverviewAudienceMap-inp')
    ).not.toBeInTheDocument();
    unmount();

    renderPanel({ hasCountryData: true });
    expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
  });

  describe('list of countries', () => {
    beforeEach(() => {
      window.localStorage.setItem(
        'xpack.digitalExperience.overview.audienceMapView',
        JSON.stringify('list')
      );
    });

    it('lists the countries by name with their share of the page loads', () => {
      renderPanel({ hasCountryData: true });

      const list = within(screen.getByTestId('digitalExperienceOverviewCountries'));
      expect(list.getByText('Germany')).toBeInTheDocument();
      expect(list.getByText('France')).toBeInTheDocument();
      expect(list.getByText('30', { selector: 'strong' })).toBeInTheDocument();
      expect(list.getByText(/75%/)).toBeInTheDocument();
    });

    it('links each country to its sessions, and filters the Overview by it on a click', () => {
      renderPanel({ hasCountryData: true });

      expect(screen.getByRole('link', { name: 'Sessions on DE' })).toHaveAttribute(
        'href',
        '/sessions?country=DE'
      );
      fireEvent.click(screen.getByRole('button', { name: 'Filter by FR' }));
      expect(onSelectFilter).toHaveBeenCalledWith('country', 'FR');
    });

    it('shows every country, however many, over two lists', () => {
      const codes = ['US', 'DE', 'GB', 'FR', 'JP', 'AU', 'MX'];
      renderPanel({
        hasCountryData: true,
        countries: codes.map((name, index) => country(name, 70 - index * 10)),
      });

      const list = within(screen.getByTestId('digitalExperienceOverviewCountries'));
      expect(list.getAllByRole('link')).toHaveLength(codes.length);
      const [first, second] = list.getAllByRole('list');
      expect(within(first).getByText('France')).toBeInTheDocument();
      expect(within(second).getByText('Japan')).toBeInTheDocument();
    });

    it('lists the page loads even when no vital has a country', () => {
      renderPanel({ hasCountryData: false });

      expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
    });

    it('says so when no page load has a country', () => {
      renderPanel({ hasCountryData: true, countries: [] });

      expect(screen.getByTestId('digitalExperienceOverviewAudienceMapEmpty')).toHaveTextContent(
        'No page loads with a country'
      );
    });

    it('pages through more than twenty countries, twenty at a time', () => {
      const codes = Array.from({ length: 45 }, (_, index) => `C${index}`);
      renderPanel({
        hasCountryData: true,
        countries: codes.map((name, index) => country(name, 100 - index)),
      });

      const list = within(screen.getByTestId('digitalExperienceOverviewCountries'));
      expect(list.getAllByRole('link')).toHaveLength(20);
      expect(list.getByText('C19')).toBeInTheDocument();
      expect(list.queryByText('C20')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Page 3 of 3' }));

      expect(
        within(screen.getByTestId('digitalExperienceOverviewCountries')).getAllByRole('link')
      ).toHaveLength(5);
      expect(screen.getByText('C44')).toBeInTheDocument();
    });

    it('has no pagination while the countries fit on one page', () => {
      renderPanel({ hasCountryData: true });

      expect(
        screen.queryByTestId('digitalExperienceOverviewCountriesPagination')
      ).not.toBeInTheDocument();
    });

    it('says the usage failed, with a retry, instead of that there are no countries', () => {
      renderPanel({ hasCountryData: true, countries: [], usageError: new Error('boom') });

      expect(screen.getByTestId('digitalExperienceOverviewAudienceMapError')).toBeInTheDocument();
      expect(
        screen.queryByTestId('digitalExperienceOverviewAudienceMapEmpty')
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('digitalExperienceOverviewAudienceMapRetry'));
      expect(onRetryUsage).toHaveBeenCalledTimes(1);
    });

    it('shows a spinner while the usage loads', () => {
      renderPanel({ hasCountryData: true, countries: [], isUsageLoading: true });

      expect(screen.getByTestId('digitalExperienceOverviewAudienceMapLoading')).toBeInTheDocument();
    });
  });

  describe('where the panel is wide', () => {
    beforeEach(() => {
      jest.mocked(useResizeObserver).mockReturnValue({ width: 1400, height: 600 });
    });

    it('shows the map and the list side by side, with nothing to toggle', () => {
      renderPanel({ hasCountryData: true });

      expect(screen.getByTestId('lensEmbeddable')).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
      expect(
        screen.queryByTestId('digitalExperienceOverviewAudienceMapView-list')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceOverviewAudienceMap-inp')).toBeInTheDocument();
    });

    it('shows the map even when the list was the last view picked', () => {
      window.localStorage.setItem(
        'xpack.digitalExperience.overview.audienceMapView',
        JSON.stringify('list')
      );

      renderPanel({ hasCountryData: true });

      expect(screen.getByTestId('lensEmbeddable')).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
    });

    it('lists ten countries at a time, in one list, as tall as the map', () => {
      const codes = Array.from({ length: 25 }, (_, index) => `C${index}`);
      renderPanel({
        hasCountryData: true,
        countries: codes.map((name, index) => country(name, 100 - index)),
      });

      const list = within(screen.getByTestId('digitalExperienceOverviewCountries'));
      expect(list.getAllByRole('link')).toHaveLength(10);
      expect(list.getAllByRole('list')).toHaveLength(1);

      fireEvent.click(screen.getByRole('button', { name: 'Page 3 of 3' }));

      expect(
        within(screen.getByTestId('digitalExperienceOverviewCountries')).getAllByRole('link')
      ).toHaveLength(5);
    });

    it('says on its own side that the map has no countries, and still lists the page loads', () => {
      renderPanel({ hasCountryData: false });

      expect(screen.queryByTestId('lensEmbeddable')).not.toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceOverviewAudienceMapEmpty')).toHaveTextContent(
        'GeoIP'
      );
      expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
    });

    it('says on its own side that no page load has a country, and still draws the map', () => {
      renderPanel({ hasCountryData: true, countries: [] });

      expect(screen.getByTestId('lensEmbeddable')).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceOverviewCountriesEmpty')).toHaveTextContent(
        'No page loads with a country'
      );
    });

    it('explains where the country comes from, once, when nothing has one', () => {
      renderPanel({ hasCountryData: false, countries: [] });

      expect(screen.queryByTestId('lensEmbeddable')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('digitalExperienceOverviewAudienceMapEmpty')).toHaveLength(1);
    });

    it('keeps the retry of a usage that failed, beside the map', () => {
      renderPanel({ hasCountryData: true, countries: [], usageError: new Error('boom') });

      expect(screen.getByTestId('lensEmbeddable')).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceOverviewAudienceMapError')).toBeInTheDocument();
    });

    it('is only the list where Lens is disabled, however wide', () => {
      jest
        .mocked(useKibanaServices)
        .mockReturnValue({ uiSettings: createUiSettingsMock() } as unknown as ReturnType<
          typeof useKibanaServices
        >);

      renderPanel({ hasCountryData: true });

      expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
      expect(screen.queryByTestId('lensEmbeddable')).not.toBeInTheDocument();
    });
  });

  it('is only the list where Lens is disabled', () => {
    jest
      .mocked(useKibanaServices)
      .mockReturnValue({ uiSettings: createUiSettingsMock() } as unknown as ReturnType<
        typeof useKibanaServices
      >);

    renderPanel({ hasCountryData: true });

    expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceOverviewAudienceMapView-map')
    ).not.toBeInTheDocument();
  });

  it('shades the map by Google Core Web Vitals thresholds for LCP and INP', () => {
    renderPanel({ hasCountryData: true });

    const lcpViz = lastProps().attributes.state.visualization as {
      palette?: {
        params?: { rangeType?: string; colorStops?: Array<{ stop: number; color: string }> };
      };
    };
    expect(lcpViz.palette?.params?.rangeType).toBe('number');
    expect(lcpViz.palette?.params?.colorStops?.map(({ stop }) => stop)).toEqual([0, 2500, 4000]);

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewAudienceMap-inp'));
    const inpViz = lastProps().attributes.state.visualization as {
      palette?: {
        params?: { rangeType?: string; colorStops?: Array<{ stop: number; color: string }> };
      };
    };
    expect(inpViz.palette?.params?.colorStops?.map(({ stop }) => stop)).toEqual([0, 200, 500]);
  });

  describe('city and region drill-down below country', () => {
    it('drills down to regions and cities when a single country is filtered and GeoIP data exists', () => {
      jest.mocked(useResizeObserver).mockReturnValue({ width: 1200, height: 400 });
      jest.mocked(useOverviewFilters).mockReturnValue({
        filters: { country: [{ value: 'DE', exclude: false }] },
        params: {},
        setFilter: jest.fn(),
        setFilters: jest.fn(),
        clearFilters: jest.fn(),
        hasActiveFilters: true,
      });

      renderPanel({
        countries: [country('DE', 30)],
        regions: [country('Bavaria', 20), country('Berlin', 10)],
        cities: [country('Munich', 18), country('Berlin', 10)],
      });

      const regionsSection = screen.getByTestId('digitalExperienceOverviewRegions');
      expect(within(regionsSection).getByText('Regions in Germany')).toBeInTheDocument();
      expect(within(regionsSection).getByText('Bavaria')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('digitalExperienceOverviewGeoLevel-city'));
      const citiesSection = screen.getByTestId('digitalExperienceOverviewCities');
      expect(within(citiesSection).getByText('Cities in Germany')).toBeInTheDocument();
      expect(within(citiesSection).getByText('Munich')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('digitalExperienceOverviewCountriesBack'));
      expect(onSelectFilter).toHaveBeenCalledWith('country', 'DE');
    });

    it('stays on countries when a country is filtered but GeoIP has no region or city data', () => {
      jest.mocked(useResizeObserver).mockReturnValue({ width: 1200, height: 400 });
      jest.mocked(useOverviewFilters).mockReturnValue({
        filters: { country: [{ value: 'DE', exclude: false }] },
        params: {},
        setFilter: jest.fn(),
        setFilters: jest.fn(),
        clearFilters: jest.fn(),
        hasActiveFilters: true,
      });

      renderPanel({ countries: [country('DE', 30)] });

      expect(screen.getByTestId('digitalExperienceOverviewCountries')).toBeInTheDocument();
      expect(screen.queryByTestId('digitalExperienceOverviewRegions')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('digitalExperienceOverviewCountriesBack')
      ).not.toBeInTheDocument();
    });
  });
});
