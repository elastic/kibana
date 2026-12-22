/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type {
  ESQLSourceResult,
  EsqlView,
  EsqlViewsResult,
  IndicesAutocompleteResult,
} from '@kbn/esql-types';
import { SOURCES_TYPES } from '@kbn/esql-types';
import { getDatasets, getESQLSources, getTimeseriesIndices, getViews } from '@kbn/esql-utils';
import { DataSourceBrowser } from './data_source_browser';
import { DataSourceSelectionChange } from '../types';
import { DATA_SOURCE_BROWSER_I18N_KEYS } from './i18n';

jest.mock('@kbn/esql-utils', () => ({
  getDatasets: jest.fn(),
  getESQLSources: jest.fn(),
  getTimeseriesIndices: jest.fn(),
  getViews: jest.fn(),
}));

const getViewsMock = getViews as unknown as jest.MockedFunction<
  (http: unknown) => Promise<EsqlViewsResult>
>;
const getDatasetsMock = getDatasets as unknown as jest.MockedFunction<
  () => Promise<{ datasets: [] }>
>;
const getESQLSourcesMock = getESQLSources as jest.MockedFunction<typeof getESQLSources>;
const getTimeseriesIndicesMock = getTimeseriesIndices as jest.MockedFunction<
  typeof getTimeseriesIndices
>;

const views: EsqlView[] = [
  { name: 'errors_view', query: 'FROM logs-* | WHERE log.level == "error"' },
  { name: 'latency_view', query: 'FROM traces-*' },
];

/** The `this` the browser invoked `getViews` with. */
let viewsCallContext: unknown;

const mockViews = (result: EsqlViewsResult) => {
  getViewsMock.mockImplementation(function (this: unknown) {
    viewsCallContext = this;
    return Promise.resolve(result);
  });
};

const http = {};

const canReadViewsCapabilities = { esqlViews: { read: true } };

const renderBrowser = ({
  onSelect = jest.fn(),
  esql,
  capabilities = canReadViewsCapabilities,
  getSources,
  isTimeseries = false,
  getTimeseriesIndices: getTimeseriesIndicesProp,
}: {
  getSources?: () => Promise<ESQLSourceResult[]>;
  isTimeseries?: boolean;
  getTimeseriesIndices?: () => Promise<IndicesAutocompleteResult>;
  onSelect?: jest.Mock;
  esql?: { enrichViews?: (views: EsqlView[]) => Promise<EsqlView[]> };
  capabilities?: Record<string, Record<string, boolean>>;
} = {}) => {
  render(
    <KibanaContextProvider services={{ core: { http, application: { capabilities } }, esql }}>
      <DataSourceBrowser
        isOpen
        isTimeseries={isTimeseries}
        getSources={getSources}
        getTimeseriesIndices={getTimeseriesIndicesProp}
        onClose={jest.fn()}
        onSelect={onSelect}
        position={{ top: 0, left: 0 }}
      />
    </KibanaContextProvider>
  );

  return { onSelect };
};

const getResourceList = () => within(screen.getByTestId('esqlDataSourceBrowser'));

// Filter options are labelled with the type name, resource options with the resource name
// followed by its type, so matching the leading text picks out the filter option.
const clickTypeFilterOption = async (label: string) => {
  await userEvent.click(
    screen.getByRole('button', { name: DATA_SOURCE_BROWSER_I18N_KEYS.filterTitle })
  );
  await userEvent.click(
    await screen.findByRole('option', { name: (name: string) => name.startsWith(label) })
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  viewsCallContext = undefined;
  getESQLSourcesMock.mockResolvedValue([
    { name: 'logs-*', hidden: false, type: SOURCES_TYPES.DATA_STREAM },
  ]);
  getDatasetsMock.mockResolvedValue({ datasets: [] });
  mockViews({ views });
});

describe('DataSourceBrowser views', () => {
  it('lists the views returned for the current user alongside the other sources', async () => {
    renderBrowser();

    expect(
      await getResourceList().findByRole('option', { name: /errors_view/ })
    ).toBeInTheDocument();
    expect(getResourceList().getByRole('option', { name: /latency_view/ })).toBeInTheDocument();
    expect(getResourceList().getByRole('option', { name: /logs-\*/ })).toBeInTheDocument();
  });

  it.each([
    ['the read capability is denied', { esqlViews: { read: false } }],
    ['the ES|QL views feature is not registered', {}],
  ])('hides the View category and skips the request when %s', async (_, capabilities) => {
    renderBrowser({ capabilities });

    expect(await getResourceList().findByRole('option', { name: /logs-\*/ })).toBeInTheDocument();
    expect(
      getResourceList().queryByRole('option', { name: /errors_view/ })
    ).not.toBeInTheDocument();
    expect(getViewsMock).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole('button', { name: DATA_SOURCE_BROWSER_I18N_KEYS.filterTitle })
    );
    expect(
      screen.queryByRole('option', { name: (name: string) => name.startsWith('View') })
    ).not.toBeInTheDocument();
  });

  it('refreshes the shared views cache the editor validates against', async () => {
    renderBrowser();

    await getResourceList().findByRole('option', { name: /errors_view/ });

    expect(viewsCallContext).toEqual({ forceRefresh: true });
    expect(getViewsMock).toHaveBeenCalledWith(http);
  });

  it('keeps listing the views when enriching them fails', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    renderBrowser({
      esql: { enrichViews: jest.fn().mockRejectedValue(new Error('Streams unavailable')) },
    });

    expect(
      await getResourceList().findByRole('option', { name: /errors_view/ })
    ).toBeInTheDocument();
    expect(getResourceList().getByRole('option', { name: /latency_view/ })).toBeInTheDocument();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('labels views with the dedicated view source type', async () => {
    renderBrowser();

    const view = await getResourceList().findByRole('option', { name: /errors_view/ });
    expect(view).toHaveTextContent('View');
  });

  it('filters views independently from the other source types', async () => {
    renderBrowser();

    await getResourceList().findByRole('option', { name: /errors_view/ });

    await clickTypeFilterOption('View');

    await waitFor(() => {
      expect(getResourceList().queryByRole('option', { name: /logs-\*/ })).not.toBeInTheDocument();
    });
    expect(getResourceList().getByRole('option', { name: /errors_view/ })).toBeInTheDocument();
    expect(getResourceList().getByRole('option', { name: /latency_view/ })).toBeInTheDocument();
  });

  it('excludes views when another source type is selected', async () => {
    renderBrowser();

    await getResourceList().findByRole('option', { name: /errors_view/ });

    await clickTypeFilterOption('Stream');

    await waitFor(() => {
      expect(
        getResourceList().queryByRole('option', { name: /errors_view/ })
      ).not.toBeInTheDocument();
    });
    expect(getResourceList().getByRole('option', { name: /logs-\*/ })).toBeInTheDocument();
  });

  it('emits the view name so it can be inserted as an ES|QL source', async () => {
    const { onSelect } = renderBrowser();

    await userEvent.click(await getResourceList().findByRole('option', { name: /errors_view/ }));

    expect(onSelect).toHaveBeenCalledWith('errors_view', DataSourceSelectionChange.Add, {
      isView: true,
    });
  });

  it('still reports a view as a view when an enricher rewrites its type', async () => {
    // Streams rewrites a view's type to the backing stream's, so `type` cannot identify a view.
    const { onSelect } = renderBrowser({
      esql: {
        enrichViews: jest.fn(async (enriched: EsqlView[]) =>
          enriched.map((view) => ({ ...view, type: SOURCES_TYPES.QUERY_STREAM }))
        ),
      },
    });

    const view = await getResourceList().findByRole('option', { name: /errors_view/ });
    expect(view).toHaveTextContent('Stream');

    await userEvent.click(view);

    expect(onSelect).toHaveBeenCalledWith('errors_view', DataSourceSelectionChange.Add, {
      isView: true,
    });
  });

  it('does not report a plain index as a view', async () => {
    const { onSelect } = renderBrowser();

    await userEvent.click(await getResourceList().findByRole('option', { name: /logs-\*/ }));

    expect(onSelect).toHaveBeenCalledWith('logs-*', DataSourceSelectionChange.Add, {
      isView: false,
    });
  });
});

describe('DataSourceBrowser sources', () => {
  it('fetches the sources itself when no way to fetch them is given', async () => {
    renderBrowser();

    expect(await getResourceList().findByRole('option', { name: /logs-\*/ })).toBeInTheDocument();
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(1);
  });

  it('uses the given way to fetch the sources', async () => {
    const getSources = jest
      .fn()
      .mockResolvedValue([{ name: 'metrics-*', hidden: false, type: SOURCES_TYPES.DATA_STREAM }]);

    renderBrowser({ getSources });

    expect(
      await getResourceList().findByRole('option', { name: /metrics-\*/ })
    ).toBeInTheDocument();
    expect(getSources).toHaveBeenCalledTimes(1);
    expect(getESQLSourcesMock).not.toHaveBeenCalled();
  });

  it('fetches the time series indices itself when no way to fetch them is given', async () => {
    getTimeseriesIndicesMock.mockResolvedValue({
      indices: [{ name: 'metrics-tsdb', mode: 'time_series', aliases: [] }],
    });

    renderBrowser({ isTimeseries: true });

    expect(
      await getResourceList().findByRole('option', { name: /metrics-tsdb/ })
    ).toBeInTheDocument();
    expect(getTimeseriesIndicesMock).toHaveBeenCalledTimes(1);
  });

  it('uses the given way to fetch the time series indices', async () => {
    const getTimeseriesIndicesProp = jest
      .fn()
      .mockResolvedValue({ indices: [{ name: 'cpu-tsdb', mode: 'time_series', aliases: [] }] });

    renderBrowser({ isTimeseries: true, getTimeseriesIndices: getTimeseriesIndicesProp });

    expect(await getResourceList().findByRole('option', { name: /cpu-tsdb/ })).toBeInTheDocument();
    expect(getTimeseriesIndicesProp).toHaveBeenCalledTimes(1);
    expect(getTimeseriesIndicesMock).not.toHaveBeenCalled();
  });
});
