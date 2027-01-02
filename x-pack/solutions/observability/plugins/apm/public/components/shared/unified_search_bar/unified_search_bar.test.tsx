/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { PerformanceContextProvider } from '@kbn/ebt-tools/react';
import type { Query, TimeRange } from '@kbn/es-query';
import type { MemoryHistory } from 'history';
import { createMemoryHistory } from 'history';
import { useLocation } from 'react-router-dom';
import { UnifiedSearchBar } from '.';
import type { ApmPluginContextValue } from '../../../context/apm_plugin/apm_plugin_context';
import { MockApmPluginContextWrapper } from '../../../context/apm_plugin/mock_apm_plugin_context';
import type { UrlParams } from '../../../context/url_params_context/types';
import * as useApmDataViewHook from '../../../hooks/use_adhoc_apm_data_view';
import * as useApmParamsHook from '../../../hooks/use_apm_params';
import * as useFetcherHook from '../../../hooks/use_fetcher';
import * as useProcessorEventHook from '../../../hooks/use_processor_event';
import { fromQuery } from '../links/url_helpers';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn(),
}));

interface SearchBarProps {
  onQuerySubmit: (payload: { dateRange: TimeRange; query?: Query }, isUpdate: boolean) => void;
}

interface SetupResult {
  setQuerySpy: jest.SpyInstance;
  getQuerySpy: jest.SpyInstance;
  clearQuerySpy: jest.SpyInstance;
  setTimeSpy: jest.SpyInstance;
  setRefreshIntervalSpy: jest.SpyInstance;
}

async function setup({
  urlParams,
  history,
  SearchBar,
}: {
  urlParams: UrlParams;
  history: MemoryHistory;
  SearchBar?: React.ComponentType<SearchBarProps>;
}): Promise<SetupResult> {
  history.replace({
    pathname: '/services',
    search: fromQuery(urlParams),
  });

  const setQuerySpy = jest.fn();
  const getQuerySpy = jest.fn();
  const clearQuerySpy = jest.fn();
  const setTimeSpy = jest.fn();
  const setRefreshIntervalSpy = jest.fn();

  jest.spyOn(useApmDataViewHook, 'useAdHocApmDataView').mockReturnValue({
    dataView: undefined,
    apmIndices: undefined,
    status: useFetcherHook.FETCH_STATUS.LOADING,
  });
  jest.spyOn(useFetcherHook, 'useFetcher').mockReturnValue({} as any);

  render(
    <MockApmPluginContextWrapper
      history={history}
      value={
        {
          ...(SearchBar && { unifiedSearch: { ui: { SearchBar } } }),
          core: {
            usageCollection: {
              reportUiCounter: () => {},
            },
            dataViews: {
              get: async () => {},
            },
            data: {
              query: {
                queryString: {
                  setQuery: setQuerySpy,
                  getQuery: getQuerySpy,
                  clearQuery: clearQuerySpy,
                },
                timefilter: {
                  timefilter: {
                    setTime: setTimeSpy,
                    setRefreshInterval: setRefreshIntervalSpy,
                  },
                },
              },
            },
          },
        } as unknown as ApmPluginContextValue
      }
    >
      <PerformanceContextProvider>
        <UnifiedSearchBar />
      </PerformanceContextProvider>
    </MockApmPluginContextWrapper>
  );

  return {
    setQuerySpy,
    getQuerySpy,
    clearQuerySpy,
    setTimeSpy,
    setRefreshIntervalSpy,
  };
}

describe('UnifiedSearchBar', () => {
  let history: MemoryHistory;

  beforeEach(() => {
    history = createMemoryHistory();
    jest.spyOn(history, 'push');
    jest.spyOn(history, 'replace');
  });

  afterAll(() => {
    jest.clearAllMocks();
  });

  it('sets search bar state based on URL parameters', async () => {
    jest.spyOn(useProcessorEventHook, 'useProcessorEvent').mockReturnValue(undefined);

    const search = '?method=json';
    const pathname = '/services';
    (useLocation as jest.Mock).mockReturnValue({ search, pathname });

    const expectedQuery = {
      query: 'service.name:"opbeans-android"',
      language: 'kuery',
    };

    const expectedTimeRange = {
      from: 'now-15m',
      to: 'now',
    };

    const refreshInterval = {
      pause: false,
      value: 5000,
    };

    const urlParams = {
      kuery: expectedQuery.query,
      rangeFrom: expectedTimeRange.from,
      rangeTo: expectedTimeRange.to,
      environment: 'ENVIRONMENT_ALL',
      comparisonEnabled: true,
      serviceGroup: '',
      offset: '1d',
      refreshPaused: refreshInterval.pause,
      refreshInterval: refreshInterval.value,
    };

    jest.spyOn(useApmParamsHook, 'useApmParams').mockReturnValue({ query: urlParams, path: {} });

    const { setQuerySpy, setTimeSpy, setRefreshIntervalSpy } = await setup({
      history,
      urlParams,
    });

    await waitFor(() => {
      expect(setQuerySpy).toHaveBeenCalledWith(expectedQuery);
      expect(setTimeSpy).toHaveBeenCalledWith(expectedTimeRange);
      expect(setRefreshIntervalSpy).toHaveBeenCalledWith(refreshInterval);
    });
  });

  it('forwards showFilterBar to the unified search component', async () => {
    jest.spyOn(useProcessorEventHook, 'useProcessorEvent').mockReturnValue(undefined);

    const searchBarSpy = jest.fn(() => <div />);
    const search = '?method=json';
    const pathname = '/service-map';
    (useLocation as jest.Mock).mockReturnValue({ search, pathname });

    const urlParams = {
      kuery: '',
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      environment: 'ENVIRONMENT_ALL',
      comparisonEnabled: true,
      serviceGroup: '',
      offset: '1d',
    };

    jest.spyOn(useApmParamsHook, 'useApmParams').mockReturnValue({ query: urlParams, path: {} });

    render(
      <MockApmPluginContextWrapper
        history={history}
        value={
          {
            unifiedSearch: {
              ui: {
                SearchBar: searchBarSpy,
              },
            },
          } as unknown as ApmPluginContextValue
        }
      >
        <PerformanceContextProvider>
          <UnifiedSearchBar showFilterBar />
        </PerformanceContextProvider>
      </MockApmPluginContextWrapper>
    );

    await waitFor(() => {
      expect(searchBarSpy).toHaveBeenCalled();
    });

    const firstCallProps = (searchBarSpy.mock.calls as any[])[0][0] as { showFilterBar: boolean };
    expect(firstCallProps.showFilterBar).toBe(true);
  });

  describe('while the APM data view is loading', () => {
    const dateRange = { from: 'now-15m', to: 'now' };
    const urlParams = {
      kuery: '',
      rangeFrom: dateRange.from,
      rangeTo: dateRange.to,
      environment: 'ENVIRONMENT_ALL',
      comparisonEnabled: true,
      serviceGroup: '',
      offset: '1d',
    };

    async function renderSearchBar() {
      jest.spyOn(useProcessorEventHook, 'useProcessorEvent').mockReturnValue(undefined);
      jest.spyOn(useApmParamsHook, 'useApmParams').mockReturnValue({ query: urlParams, path: {} });
      (useLocation as jest.Mock).mockReturnValue({
        pathname: '/services',
        search: fromQuery(urlParams),
      });

      const capture = jest.fn<void, [SearchBarProps]>();
      function SearchBar(props: SearchBarProps) {
        capture(props);
        const initialSubmit = React.useRef(props.onQuerySubmit);
        React.useEffect(() => {
          initialSubmit.current(
            {
              dateRange: { from: 'now-1d', to: 'now' },
              query: { query: 'stale', language: 'kuery' },
            },
            true
          );
        }, []);
        return null;
      }

      await setup({ history, urlParams, SearchBar });
      return capture.mock.calls[0][0].onQuerySubmit;
    }

    it('ignores the stale mount submit and the subsequent URL echo', async () => {
      const submit = await renderSearchBar();
      act(() => {
        submit({ dateRange, query: { query: '', language: 'kuery' } }, true);
      });
      expect(history.push).not.toHaveBeenCalled();
    });

    it.each([
      { from: 'now-30m', query: '' },
      { from: dateRange.from, query: 'service.name: checkout' },
    ])('applies from=$from and query="$query" once', async ({ from, query }) => {
      const submit = await renderSearchBar();
      act(() => {
        submit({ dateRange: { ...dateRange, from }, query: { query, language: 'kuery' } }, true);
      });

      expect(history.push).toHaveBeenCalledTimes(1);
      const params = new URLSearchParams(history.location.search);
      expect(params.get('rangeFrom')).toBe(from);
      expect(params.get('rangeTo')).toBe(dateRange.to);
      expect(params.get('kuery') ?? '').toBe(query);
      expect(params.get('offset')).toBe('1d');
      expect(params.get('comparisonEnabled')).toBe('true');
    });

    it('rejects invalid KQL even when the time range changes', async () => {
      const submit = await renderSearchBar();
      act(() => {
        submit(
          {
            dateRange: { from: 'now-30m', to: 'now' },
            query: { query: 'service.name: "unterminated', language: 'kuery' },
          },
          true
        );
      });
      expect(history.push).not.toHaveBeenCalled();
    });
  });

  it('preserves comparison params when query is updated', async () => {
    jest.spyOn(useProcessorEventHook, 'useProcessorEvent').mockReturnValue(undefined);

    const searchBarSpy = jest.fn(() => <div />);
    const urlParams = {
      kuery: 'service.name:"opbeans-android"',
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      environment: 'ENVIRONMENT_ALL',
      comparisonEnabled: true,
      serviceGroup: '',
      offset: '1d',
    };
    const search = fromQuery(urlParams);
    const pathname = '/service-map';

    (useLocation as jest.Mock).mockReturnValue({ search, pathname });
    jest.spyOn(useApmParamsHook, 'useApmParams').mockReturnValue({ query: urlParams, path: {} });
    jest.spyOn(useApmDataViewHook, 'useAdHocApmDataView').mockReturnValue({
      status: useFetcherHook.FETCH_STATUS.SUCCESS,
      dataView: {
        title: 'apm',
        fields: [
          {
            name: 'service.name',
            type: 'string',
            searchable: true,
            aggregatable: true,
            scripted: false,
          },
        ],
        getFieldByName: (fieldName: string) => {
          if (fieldName === 'service.name') {
            return {
              name: 'service.name',
              type: 'string',
              searchable: true,
              aggregatable: true,
              scripted: false,
            };
          }
          return undefined;
        },
      } as any,
      apmIndices: undefined,
    });

    render(
      <MockApmPluginContextWrapper
        history={history}
        value={
          {
            unifiedSearch: {
              ui: {
                SearchBar: searchBarSpy,
              },
            },
          } as unknown as ApmPluginContextValue
        }
      >
        <PerformanceContextProvider>
          <UnifiedSearchBar />
        </PerformanceContextProvider>
      </MockApmPluginContextWrapper>
    );

    await waitFor(() => {
      expect(searchBarSpy).toHaveBeenCalled();
    });

    const onQuerySubmit = (searchBarSpy.mock.calls as any[])[0][0].onQuerySubmit as (
      payload: { dateRange: { from: string; to: string }; query?: Query },
      isUpdate?: boolean
    ) => void;

    await act(async () => {
      onQuerySubmit(
        {
          dateRange: { from: 'now-30m', to: 'now' },
          query: { query: 'service.name : "opbeans-node"', language: 'kuery' },
        },
        true
      );
    });

    await waitFor(() => {
      expect(history.push).toHaveBeenCalled();
    });

    const pushArgs = (history.push as jest.Mock).mock.calls.find(
      (call) => call[0] && typeof call[0] === 'object' && 'search' in call[0]
    );
    expect(pushArgs).toBeDefined();

    const pushedSearch = pushArgs![0].search as string;
    const pushedParams = new URLSearchParams(pushedSearch);

    expect(pushedParams.get('comparisonEnabled')).toBe('true');
    expect(pushedParams.get('offset')).toBe('1d');
    expect(pushedParams.get('kuery')).toBe('service.name : "opbeans-node"');
  });
});
