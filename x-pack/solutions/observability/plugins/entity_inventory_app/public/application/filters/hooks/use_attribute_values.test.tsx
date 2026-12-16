/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { UI_SETTINGS } from '@kbn/data-service';
import type { Filter } from '@kbn/es-query';
import type { AttributeValuesResponse } from '@kbn/entity-inventory-plugin/common';
import { TIMINGS_FIXTURE } from '../../performance_overlay/__fixtures__/list_diagnostics';
import { createFixtureEntityInventoryApiClient } from '../../../__fixtures__/inventory_client';
import { createAppServicesMock } from '../../../mocks';
import {
  ATTRIBUTE_VALUES_QUERY_KEY,
  ATTRIBUTE_VALUES_STALE_TIME_MS,
} from '../utils/attribute_values_cache';
import { useAttributeValues } from './use_attribute_values';
import type { AttributeValuesParams } from './use_attribute_values';

const mockGetFilterValues = jest.fn();

// Created once per test: a new `inventoryApi` on every render would make the hook fetch again.
let services: ReturnType<typeof createAppServicesMock>;
let queryClient: QueryClient;

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <KibanaContextProvider services={services}>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </KibanaContextProvider>
);

const params: AttributeValuesParams = {
  attribute: 'os.type',
  types: ['host'],
  filters: {},
  selected: [],
  timeRange: { from: 'now-15m', to: 'now' },
};

const otherFilters = { 'cloud.provider': ['aws'] };

const response = (
  values: string[],
  overrides: Partial<AttributeValuesResponse> = {}
): AttributeValuesResponse => ({
  values,
  invalidSelections: [],
  truncated: false,
  errors: [],
  timings: TIMINGS_FIXTURE,
  ...overrides,
});

const render = (initialProps: AttributeValuesParams = params) =>
  renderHook((hookParams) => useAttributeValues(hookParams), { initialProps, wrapper });

const lastBody = () => mockGetFilterValues.mock.calls[mockGetFilterValues.mock.calls.length - 1][0];

describe('useAttributeValues', () => {
  beforeEach(() => {
    mockGetFilterValues.mockReset();
    queryClient = new QueryClient({
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    services = createAppServicesMock({
      inventoryApi: {
        ...createFixtureEntityInventoryApiClient(),
        getFilterValues: mockGetFilterValues,
      },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    queryClient.clear();
  });

  it('loads the values', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));

    const { result } = render();

    expect(result.current.isLoading).toBe(true);

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.values).toEqual(['linux']);
    expect(result.current.invalidSelections).toEqual([]);
    expect(result.current.error).toBeUndefined();
  });

  it('reports a selection that is not in the values as invalid', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));

    const { result } = render({ ...params, selected: ['linux', 'windows'] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.invalidSelections).toEqual(['windows']);
  });

  it('does not report a selection as invalid when the values are truncated', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux'], { truncated: true }));

    const { result } = render({ ...params, selected: ['windows'] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.values).toEqual(['linux']);
    expect(result.current.invalidSelections).toEqual([]);
  });

  it('does not report a selection as invalid when a source failed', async () => {
    mockGetFilterValues.mockResolvedValue(
      response(['linux'], {
        errors: [
          { indexPattern: 'metrics-system.*', kind: 'failed', status: 403, reason: 'forbidden' },
        ],
      })
    );

    const { result } = render({ ...params, selected: ['windows'] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.values).toEqual(['linux']);
    expect(result.current.invalidSelections).toEqual([]);
  });

  it('still reports a selection as invalid when a source has no readable index', async () => {
    mockGetFilterValues.mockResolvedValue(
      response(['linux'], {
        errors: [
          {
            indexPattern: 'metrics-hostmetricsreceiver.otel-*',
            status: null,
            kind: 'noReadableIndex',
            reason: 'no readable index behind "metrics-hostmetricsreceiver.otel-*" maps @timestamp',
          },
        ],
      })
    );

    const { result } = render({ ...params, selected: ['windows'] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.values).toEqual(['linux']);
    expect(result.current.invalidSelections).toEqual(['windows']);
  });

  it('does not report a selection as invalid when the values are partial', async () => {
    mockGetFilterValues.mockResolvedValue(
      response(['linux'], {
        errors: [
          {
            indexPattern: 'metrics-system.*',
            status: null,
            kind: 'partial',
            reason:
              'partial result: some shards or clusters did not answer, so values may be missing',
          },
        ],
      })
    );

    const { result } = render({ ...params, selected: ['windows'] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.invalidSelections).toEqual([]);
  });

  it('sends the params with the time range resolved to absolute bounds and no selection', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));

    const { result } = render({ ...params, selected: ['linux'], filters: { a: ['b'] } });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const body = lastBody();
    expect(body).toEqual({
      attribute: 'os.type',
      types: ['host'],
      filters: { a: ['b'] },
      selected: [],
      from: expect.any(String),
      to: expect.any(String),
    });
    expect(Date.parse(body.to) - Date.parse(body.from)).toBe(15 * 60 * 1000);
  });

  it('loads the values again when the params change', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({ ...params, filters: otherFilters });

    await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
    expect(lastBody().filters).toEqual(otherFilters);
  });

  it('does not load the values again for equal params', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({ ...params, filters: {}, types: [...params.types] });

    expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
  });

  it('does not load the values again when only the selection changes', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux', 'windows']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({ ...params, selected: ['linux', 'macos'] });

    expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.invalidSelections).toEqual(['macos']);
  });

  it('uses the cached values when the params come back within the buffer', async () => {
    mockGetFilterValues
      .mockResolvedValueOnce(response(['linux']))
      .mockResolvedValueOnce(response(['windows']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.values).toEqual(['linux']));

    rerender({ ...params, filters: otherFilters });
    await waitFor(() => expect(result.current.values).toEqual(['windows']));

    rerender(params);

    await waitFor(() => expect(result.current.values).toEqual(['linux']));
    expect(result.current.isLoading).toBe(false);
    expect(mockGetFilterValues).toHaveBeenCalledTimes(2);
  });

  it('loads the values again when the params come back after the buffer', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    rerender({ ...params, filters: otherFilters });
    await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + ATTRIBUTE_VALUES_STALE_TIME_MS + 1);
    rerender(params);

    await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(3));
  });

  it('keeps the previous values while the new ones load', async () => {
    mockGetFilterValues
      .mockResolvedValueOnce(response(['linux']))
      .mockImplementationOnce(() => new Promise(() => {}));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.values).toEqual(['linux']));

    rerender({ ...params, filters: otherFilters });

    await waitFor(() => expect(result.current.isLoading).toBe(true));
    expect(result.current.values).toEqual(['linux']);
  });

  it('aborts the previous request when the params change', async () => {
    mockGetFilterValues
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(1));
    const [, { signal }] = mockGetFilterValues.mock.calls[0];

    rerender({ ...params, filters: otherFilters });

    await waitFor(() => expect(result.current.values).toEqual(['linux']));
    expect(signal.aborted).toBe(true);
  });

  it('ignores a response that arrives after the params changed', async () => {
    let resolveFirst: (value: AttributeValuesResponse) => void = () => {};
    mockGetFilterValues
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce(response(['new']));
    const { result, rerender } = render();

    rerender({ ...params, filters: otherFilters });
    await waitFor(() => expect(result.current.values).toEqual(['new']));

    await act(async () => resolveFirst(response(['old'])));

    expect(result.current.values).toEqual(['new']);
  });

  it('returns the error when the request fails', async () => {
    mockGetFilterValues.mockRejectedValue(new Error('failed'));

    const { result } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toEqual(new Error('failed'));
    expect(result.current.values).toEqual([]);
  });

  it('returns an error when the request fails with something that is not an error', async () => {
    mockGetFilterValues.mockRejectedValue('failed');

    const { result } = render();
    await waitFor(() => expect(result.current.error).toBeDefined());

    expect(result.current.error).toEqual(new Error('failed'));
    expect(result.current.values).toEqual([]);
  });

  it('returns an error without a request when the time range is invalid', async () => {
    const { result } = render({ ...params, timeRange: { from: 'not a date', to: 'now' } });
    await waitFor(() => expect(result.current.error).toBeDefined());

    expect(result.current.error?.message).toMatch(/Invalid time range/);
    expect(mockGetFilterValues).not.toHaveBeenCalled();
  });

  it('clears the error when a new request starts', async () => {
    mockGetFilterValues
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.error).toBeDefined());

    rerender({ ...params, filters: otherFilters });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toBeUndefined();
    expect(result.current.values).toEqual(['linux']);
  });

  it('loads the values again for a different time range', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({ ...params, timeRange: { from: 'now-1h', to: 'now' } });

    await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
    expect(Date.parse(lastBody().to) - Date.parse(lastBody().from)).toBe(60 * 60 * 1000);
  });

  it('loads the values again for different types', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({ ...params, types: ['host', 'k8s.pod'] });

    await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
    expect(lastBody().types).toEqual(['host', 'k8s.pod']);
  });

  it('uses the cached values when the same filter values come in another order', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result, rerender } = render({
      ...params,
      types: ['host', 'k8s.pod'],
      filters: { 'cloud.provider': ['aws', 'gcp'] },
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({
      ...params,
      types: ['k8s.pod', 'host'],
      filters: { 'cloud.provider': ['gcp', 'aws'] },
    });
    await act(async () => {});

    expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
    expect(result.current.values).toEqual(['linux']);
  });

  it('keeps the values of each attribute apart', async () => {
    mockGetFilterValues.mockImplementation(async ({ attribute }) =>
      response([`${attribute} value`])
    );

    const osType = render();
    const cloudProvider = render({ ...params, attribute: 'cloud.provider' });
    await waitFor(() => expect(osType.result.current.isLoading).toBe(false));
    await waitFor(() => expect(cloudProvider.result.current.isLoading).toBe(false));

    expect(osType.result.current.values).toEqual(['os.type value']);
    expect(cloudProvider.result.current.values).toEqual(['cloud.provider value']);
    expect(mockGetFilterValues).toHaveBeenCalledTimes(2);
  });

  it('sends one request for components that ask for the same params', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));

    const first = render();
    const second = render();
    await waitFor(() => expect(first.result.current.isLoading).toBe(false));
    await waitFor(() => expect(second.result.current.isLoading).toBe(false));

    expect(first.result.current.values).toEqual(['linux']);
    expect(second.result.current.values).toEqual(['linux']);
    expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
  });

  it('uses a buffer of one minute for the cache and does not retry', async () => {
    mockGetFilterValues.mockResolvedValue(response(['linux']));
    const { result } = render();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const [query] = queryClient.getQueryCache().findAll({ queryKey: ATTRIBUTE_VALUES_QUERY_KEY });

    expect(query.options).toMatchObject({
      staleTime: ATTRIBUTE_VALUES_STALE_TIME_MS,
      cacheTime: ATTRIBUTE_VALUES_STALE_TIME_MS,
      retry: false,
    });
  });

  describe('with a search bar query', () => {
    const kql = { language: 'kuery', query: 'host.name: web*' };

    it.each([
      ['a KQL query', kql],
      ['a Lucene query', { language: 'lucene', query: 'host.name:web*' }],
    ])('sends %s with the request', async (_label, query) => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({ ...params, searchBar: { query } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(lastBody().documentFilter).toEqual({ bool: expect.any(Object) });
      expect(JSON.stringify(lastBody().documentFilter)).toContain('host.name');
      expect(JSON.stringify(lastBody().documentFilter)).toContain('web');
    });

    it('builds the clause with the leading wildcard setting of the user', async () => {
      (services.uiSettings.get as jest.Mock).mockImplementation(
        (key: string) => key === UI_SETTINGS.QUERY_ALLOW_LEADING_WILDCARDS
      );
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({
        ...params,
        searchBar: { query: { language: 'kuery', query: 'host.name: *web' } },
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(JSON.stringify(lastBody().documentFilter)).toContain('*web');
    });

    it('sends no query when there is none', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({ ...params, searchBar: { query: undefined } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(lastBody()).not.toHaveProperty('documentFilter');
    });

    it('loads the values again when the query changes', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));
      const { result, rerender } = render({ ...params, searchBar: { query: kql } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender({ ...params, searchBar: { query: { ...kql, query: 'host.name: db*' } } });

      await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
      expect(JSON.stringify(lastBody().documentFilter)).toContain('db');
      expect(JSON.stringify(lastBody().documentFilter)).not.toContain('web');
    });

    it('does not load the values again for the same query with other spaces around it', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));
      const { result, rerender } = render({ ...params, searchBar: { query: kql } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender({ ...params, searchBar: { query: { ...kql, query: ` ${kql.query} ` } } });

      expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
    });

    it('loads the values again when the query is cleared', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));
      const { result, rerender } = render({ ...params, searchBar: { query: kql } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender({ ...params, searchBar: { query: { language: 'kuery', query: '' } } });

      await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
      expect(lastBody()).not.toHaveProperty('documentFilter');
    });

    it('reports a selection that the query leaves out as invalid', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({
        ...params,
        searchBar: { query: kql },
        selected: ['linux', 'windows'],
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.invalidSelections).toEqual(['windows']);
    });

    it('sends the query together with the search when the server handles the search', async () => {
      mockGetFilterValues.mockImplementation(async (body: { search?: string }) =>
        body.search ? response(['linux']) : response(['linux', 'windows'], { truncated: true })
      );

      const { result } = render({ ...params, search: 'lin', searchBar: { query: kql } });
      await waitFor(() => expect(result.current.values).toEqual(['linux']));

      expect(lastBody()).toMatchObject({
        search: 'lin',
        documentFilter: { bool: expect.any(Object) },
      });
    });
  });

  describe('with the pills of the search bar', () => {
    const pill = (overrides: Partial<Filter['meta']> = {}): Filter => ({
      meta: {
        alias: null,
        type: 'phrase',
        key: 'host.name',
        params: { query: 'web-1' },
        ...overrides,
      },
      query: { match_phrase: { 'host.name': 'web-1' } },
    });
    const clause = { match_phrase: { 'host.name': 'web-1' } };

    it('sends a pill as a clause of the document filter', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({ ...params, searchBar: { filters: [pill()] } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(lastBody().documentFilter).toEqual({
        bool: { must: [], filter: [clause], should: [], must_not: [] },
      });
    });

    it('sends a negated pill as an exclusion', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({ ...params, searchBar: { filters: [pill({ negate: true })] } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(lastBody().documentFilter).toEqual({
        bool: { must: [], filter: [], should: [], must_not: [clause] },
      });
    });

    it('sends nothing for a disabled pill', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({ ...params, searchBar: { filters: [pill({ disabled: true })] } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(lastBody()).not.toHaveProperty('documentFilter');
    });

    it('sends the query and the pills together in one clause', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));

      const { result } = render({
        ...params,
        searchBar: { query: { language: 'kuery', query: 'os.type: linux' }, filters: [pill()] },
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const documentFilter = JSON.stringify(lastBody().documentFilter);
      expect(documentFilter).toContain('os.type');
      expect(documentFilter).toContain('web-1');
    });

    it('loads the values again when a pill changes', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));
      const { result, rerender } = render({ ...params, searchBar: { filters: [pill()] } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender({
        ...params,
        searchBar: { filters: [pill(), pill({ negate: true, key: 'host.os' })] },
      });

      await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
    });

    it('does not load the values again for an equal list of pills', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux']));
      const { result, rerender } = render({ ...params, searchBar: { filters: [pill()] } });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender({ ...params, searchBar: { filters: [pill()] } });

      expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
    });
  });

  describe('with a search', () => {
    const complete = () => mockGetFilterValues.mockResolvedValue(response(['linux', 'windows']));

    const cut = () =>
      mockGetFilterValues.mockImplementation(async (body: { search?: string }) =>
        body.search ? response(['linux']) : response(['linux', 'windows'], { truncated: true })
      );

    it('does not ask the server for a search when the list is complete', async () => {
      complete();

      const { result } = render({ ...params, search: 'lin' });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      await act(async () => {});

      expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
      expect(lastBody()).not.toHaveProperty('search');
      expect(result.current.values).toEqual(['linux', 'windows']);
      expect(result.current.canSearchOnServer).toBe(false);
    });

    it('still reports the invalid selections when the browser handles the search', async () => {
      complete();

      const { result } = render({ ...params, search: 'lin', selected: ['linux', 'gone'] });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.invalidSelections).toEqual(['gone']);
    });

    it('asks the server for the search when the list was cut', async () => {
      cut();

      const { result } = render({ ...params, search: 'lin' });

      await waitFor(() => expect(result.current.values).toEqual(['linux']));
      expect(mockGetFilterValues).toHaveBeenCalledTimes(2);
      expect(lastBody().search).toBe('lin');
      expect(result.current.canSearchOnServer).toBe(true);
    });

    it('does not report a selection as invalid while the results of the server are shown', async () => {
      cut();

      const { result } = render({ ...params, search: 'lin', selected: ['windows'] });
      await waitFor(() => expect(result.current.values).toEqual(['linux']));

      expect(result.current.invalidSelections).toEqual([]);
    });

    it('shows the list without the search while the results of the search load', async () => {
      mockGetFilterValues
        .mockResolvedValueOnce(response(['linux', 'windows'], { truncated: true }))
        .mockImplementationOnce(() => new Promise(() => {}));

      const { result } = render({ ...params, search: 'lin' });

      await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(result.current.isLoading).toBe(true));
      expect(result.current.values).toEqual(['linux', 'windows']);
    });

    it('sends the text trimmed and in lowercase', async () => {
      cut();

      const { result } = render({ ...params, search: '  Lin ' });
      await waitFor(() => expect(result.current.values).toEqual(['linux']));

      expect(lastBody().search).toBe('lin');
    });

    it.each([undefined, '', '   '])('sends no search for %p', async (search) => {
      cut();

      const { result } = render({ ...params, search });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      await act(async () => {});

      expect(mockGetFilterValues).toHaveBeenCalledTimes(1);
      expect(lastBody()).not.toHaveProperty('search');
    });

    it('loads the values again for a new text, and not for the same text in another case', async () => {
      cut();
      const { result, rerender } = render({ ...params, search: 'lin' });
      await waitFor(() => expect(result.current.values).toEqual(['linux']));
      expect(mockGetFilterValues).toHaveBeenCalledTimes(2);

      rerender({ ...params, search: ' LIN ' });
      await act(async () => {});
      expect(mockGetFilterValues).toHaveBeenCalledTimes(2);

      rerender({ ...params, search: 'win' });
      await waitFor(() => expect(mockGetFilterValues).toHaveBeenCalledTimes(3));
    });

    it('uses the cached values when the search goes back to a text it already has', async () => {
      cut();
      const { result, rerender } = render();
      await waitFor(() => expect(result.current.values).toEqual(['linux', 'windows']));

      rerender({ ...params, search: 'lin' });
      await waitFor(() => expect(result.current.values).toEqual(['linux']));

      rerender({ ...params, search: '' });

      await waitFor(() => expect(result.current.values).toEqual(['linux', 'windows']));
      expect(mockGetFilterValues).toHaveBeenCalledTimes(2);
    });

    it('returns the error when the search request fails, and no values', async () => {
      mockGetFilterValues.mockImplementation(async (body: { search?: string }) => {
        if (body.search) {
          throw new Error('search failed');
        }
        return response(['linux', 'windows'], { truncated: true });
      });

      const { result } = render({ ...params, search: 'lin' });

      await waitFor(() => expect(result.current.error).toEqual(new Error('search failed')));
      expect(result.current.values).toEqual([]);
    });

    it('gives the size of the complete list, also while the results of a search are shown', async () => {
      mockGetFilterValues.mockResolvedValue(response(['linux', 'windows']));

      const { result } = render({ ...params, search: 'lin' });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.totalValues).toBe(2);
      expect(result.current.isTotalExact).toBe(true);
    });

    it('gives the size of the list it has, and says it is not exact, when the list is cut', async () => {
      cut();

      const { result } = render({ ...params, search: 'lin' });
      await waitFor(() => expect(result.current.values).toEqual(['linux']));

      expect(result.current.totalValues).toBe(2);
      expect(result.current.isTotalExact).toBe(false);
    });

    it('says when the list is cut', async () => {
      cut();

      const { result } = render();
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.isTruncated).toBe(true);
    });

    it('says when the list is not cut', async () => {
      complete();

      const { result } = render();
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.isTruncated).toBe(false);
    });
  });
});
