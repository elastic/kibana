/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { act, renderHook } from '@testing-library/react';
import type {
  DetailsResponse,
  InventoryRow,
  ListResponse,
  MetricSeriesByEntityId,
} from '@kbn/entity-inventory-plugin/common';
import type { TimeRange } from '@kbn/es-query';
import type { EntityInventoryApiClient } from '../../inventory_api/client';
import { createFixtureEntityInventoryApiClient } from '../../__fixtures__/inventory_client';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../mocks';
import { SPARKLINES_LOAD_ERROR_TOAST_TITLE } from '../translations';
import * as searchContext from '../context/search_context';
import { INITIAL_LIST_RESPONSE } from './use_entity_list';
import { useEntitySparklines } from './use_entity_sparklines';

const ROWS: InventoryRow[] = Array.from({ length: 25 }, (_, index) => ({
  'entity.id': `host:${index}`,
  'host.id': `id-${index}`,
  'host.name': `host-${index}`,
  'system.cpu.utilization': index / 100,
}));

const LIST: ListResponse = {
  ...INITIAL_LIST_RESPONSE,
  columns: [
    { name: 'entity.id', kind: 'id' },
    { name: 'host.id', kind: 'identity' },
    { name: 'host.name', kind: 'identity' },
    { name: 'system.cpu.utilization', kind: 'metric', agg: 'avg', unit: 'percent' },
  ],
  rows: ROWS,
};

const PAGE_1 = ROWS.slice(0, 10);
const PAGE_2 = ROWS.slice(10, 20);

const PAGE_1_ENTITIES = [
  { 'host.id': 'id-0', 'host.name': 'host-0' },
  { 'host.id': 'id-1', 'host.name': 'host-1' },
  { 'host.id': 'id-2', 'host.name': 'host-2' },
  { 'host.id': 'id-3', 'host.name': 'host-3' },
  { 'host.id': 'id-4', 'host.name': 'host-4' },
  { 'host.id': 'id-5', 'host.name': 'host-5' },
  { 'host.id': 'id-6', 'host.name': 'host-6' },
  { 'host.id': 'id-7', 'host.name': 'host-7' },
  { 'host.id': 'id-8', 'host.name': 'host-8' },
  { 'host.id': 'id-9', 'host.name': 'host-9' },
];

const buildTimeseries = (rows: InventoryRow[]): MetricSeriesByEntityId =>
  Object.fromEntries(
    rows.map((row) => [
      `${row['entity.id']}`,
      { 'system.cpu.utilization': [{ x: '2026-12-08T00:00:00.000Z', y: 1 }] },
    ])
  );

const fixtureClient = createFixtureEntityInventoryApiClient();

const createClientMock = () => ({
  getTypes: jest.fn(fixtureClient.getTypes),
  getEntities: jest.fn(fixtureClient.getEntities),
  getFilterValues: jest.fn(fixtureClient.getFilterValues),
  getEntityDetails: jest.fn(fixtureClient.getEntityDetails),
});

const respondWith = async (timeseries: MetricSeriesByEntityId): Promise<DetailsResponse> => ({
  ...(await fixtureClient.getEntityDetails('host', { from: '', to: '', entities: [] }, {})),
  timeseries,
});

interface HookProps {
  list: ListResponse;
  visibleRows: InventoryRow[];
  isListLoading: boolean;
}

const renderUseEntitySparklines = (
  inventoryApi: EntityInventoryApiClient,
  { list = LIST, visibleRows = PAGE_1, isListLoading = false }: Partial<HookProps> = {}
) => {
  const history = createMemoryHistory();
  const services = createAppServicesMock({ inventoryApi });

  const rendered = renderHook(
    (props: HookProps) => useEntitySparklines({ entityType: 'host', ...props }),
    {
      initialProps: { list, visibleRows, isListLoading },
      wrapper: ({ children }) => (
        <MockEntityInventoryProvider entityCategory="hosts" services={services} history={history}>
          {children}
        </MockEntityInventoryProvider>
      ),
    }
  );
  return { ...rendered, services };
};

/** Lets the settled requests' handlers run. */
const flushRequests = () => act(async () => {});

/** Makes the search context report the range `getDateRange` returns on each render. */
const mockDateRange = (getDateRange: () => TimeRange) => {
  const { useEntityInventorySearch } = searchContext;
  jest.spyOn(searchContext, 'useEntityInventorySearch').mockImplementation(() => ({
    ...useEntityInventorySearch(),
    dateRange: getDateRange(),
  }));
};

const toIdentities = (rows: InventoryRow[]) =>
  rows.map((row) => ({ 'host.id': row['host.id'], 'host.name': row['host.name'] }));

describe('useEntitySparklines', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('requests the visible entities with their identity values and the selected range', () => {
    const now = new Date('2026-12-08T10:00:00.000Z');
    jest.useFakeTimers({ now });
    const inventoryApi = createClientMock();

    renderUseEntitySparklines(inventoryApi);

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(1);
    const [[type, request]] = inventoryApi.getEntityDetails.mock.calls;
    expect(type).toBe('host');
    expect(request).toEqual({
      from: '2026-12-08T09:45:00.000Z',
      to: '2026-12-08T10:00:00.000Z',
      entities: PAGE_1_ENTITIES,
    });
  });

  it('reports loading, then the series of the visible entities', async () => {
    const inventoryApi = createClientMock();
    let respond: (response: DetailsResponse) => void = () => {};
    inventoryApi.getEntityDetails.mockImplementationOnce(
      () =>
        new Promise<DetailsResponse>((resolve) => {
          respond = resolve;
        })
    );
    const { result } = renderUseEntitySparklines(inventoryApi);

    expect(result.current).toMatchObject({ data: {}, loading: true, error: undefined });

    respond(await respondWith(buildTimeseries(PAGE_1)));
    await flushRequests();

    expect(result.current).toMatchObject({
      data: buildTimeseries(PAGE_1),
      loading: false,
      error: undefined,
    });
  });

  it('reports loading and keeps the loaded series while a new page is requested', async () => {
    const inventoryApi = createClientMock();
    inventoryApi.getEntityDetails.mockImplementationOnce(() =>
      respondWith(buildTimeseries(PAGE_1))
    );
    const { result, rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    let respond: (response: DetailsResponse) => void = () => {};
    inventoryApi.getEntityDetails.mockImplementationOnce(
      () =>
        new Promise<DetailsResponse>((resolve) => {
          respond = resolve;
        })
    );
    rerender({ list: LIST, visibleRows: PAGE_2, isListLoading: false });
    await flushRequests();

    expect(result.current).toMatchObject({ data: buildTimeseries(PAGE_1), loading: true });

    respond(await respondWith(buildTimeseries(PAGE_2)));
    await flushRequests();

    expect(result.current).toMatchObject({ data: buildTimeseries(PAGE_2), loading: false });
  });

  it('sends no request when only the range changes, since the shown rows are of the old list', async () => {
    let dateRange: TimeRange = { from: 'now-15m', to: 'now' };
    mockDateRange(() => dateRange);
    const inventoryApi = createClientMock();
    const { rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    dateRange = { from: 'now-1h', to: 'now' };
    rerender({ list: LIST, visibleRows: PAGE_1, isListLoading: false });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(1);
  });

  it('sends no request and reports loading without series while the list reloads, even when the page changes', async () => {
    const inventoryApi = createClientMock();
    inventoryApi.getEntityDetails.mockImplementationOnce(() =>
      respondWith(buildTimeseries(PAGE_1))
    );
    const { result, rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    rerender({ list: LIST, visibleRows: PAGE_1, isListLoading: true });
    await flushRequests();
    rerender({ list: LIST, visibleRows: PAGE_2, isListLoading: true });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ data: {}, loading: true });
  });

  it('sends one request with the current range once the reloaded list arrives', async () => {
    let dateRange: TimeRange = {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
    };
    mockDateRange(() => dateRange);
    const inventoryApi = createClientMock();
    const { rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    dateRange = { from: '2026-12-03T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z' };
    rerender({ list: LIST, visibleRows: PAGE_1, isListLoading: true });
    await flushRequests();
    const reloadedList = { ...LIST, rows: ROWS.slice(10) };
    rerender({ list: reloadedList, visibleRows: PAGE_2, isListLoading: false });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(2);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[1];
    expect(request).toEqual({
      from: '2026-12-03T00:00:00.000Z',
      to: '2026-12-04T00:00:00.000Z',
      entities: toIdentities(PAGE_2),
    });
  });

  it('requests a page again when going back to it', async () => {
    const inventoryApi = createClientMock();
    const { rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    rerender({ list: LIST, visibleRows: PAGE_2, isListLoading: false });
    await flushRequests();
    rerender({ list: LIST, visibleRows: PAGE_1, isListLoading: false });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(3);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[2];
    expect(request.entities).toEqual(PAGE_1_ENTITIES);
  });

  it('requests the page again with the new identity fields when the list columns change', async () => {
    const inventoryApi = createClientMock();
    const { rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    const listWithoutHostName = {
      ...LIST,
      columns: LIST.columns.filter(({ name }) => name !== 'host.name'),
    };
    rerender({ list: listWithoutHostName, visibleRows: PAGE_1, isListLoading: false });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(2);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[1];
    expect(request.entities).toEqual([
      { 'host.id': 'id-0' },
      { 'host.id': 'id-1' },
      { 'host.id': 'id-2' },
      { 'host.id': 'id-3' },
      { 'host.id': 'id-4' },
      { 'host.id': 'id-5' },
      { 'host.id': 'id-6' },
      { 'host.id': 'id-7' },
      { 'host.id': 'id-8' },
      { 'host.id': 'id-9' },
    ]);
  });

  it('reports a failed request with an error toast, and clears the error when the next request succeeds', async () => {
    const inventoryApi = createClientMock();
    const failWith = new Error('Request failed');
    inventoryApi.getEntityDetails.mockRejectedValueOnce(failWith);
    const { result, rerender, services } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    expect(result.current).toMatchObject({
      data: {},
      loading: false,
      error: failWith,
      sourceProblems: [],
    });
    expect(services.notifications.toasts.addError).toHaveBeenCalledWith(failWith, {
      title: SPARKLINES_LOAD_ERROR_TOAST_TITLE,
    });

    inventoryApi.getEntityDetails.mockImplementationOnce(() =>
      respondWith(buildTimeseries(PAGE_2))
    );
    rerender({ list: LIST, visibleRows: PAGE_2, isListLoading: false });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(2);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[1];
    expect(request.entities).toEqual([
      { 'host.id': 'id-10', 'host.name': 'host-10' },
      { 'host.id': 'id-11', 'host.name': 'host-11' },
      { 'host.id': 'id-12', 'host.name': 'host-12' },
      { 'host.id': 'id-13', 'host.name': 'host-13' },
      { 'host.id': 'id-14', 'host.name': 'host-14' },
      { 'host.id': 'id-15', 'host.name': 'host-15' },
      { 'host.id': 'id-16', 'host.name': 'host-16' },
      { 'host.id': 'id-17', 'host.name': 'host-17' },
      { 'host.id': 'id-18', 'host.name': 'host-18' },
      { 'host.id': 'id-19', 'host.name': 'host-19' },
    ]);
    expect(result.current).toMatchObject({
      data: buildTimeseries(PAGE_2),
      loading: false,
      error: undefined,
    });
    expect(services.notifications.toasts.addError).toHaveBeenCalledTimes(1);
  });

  it('reports no source problems before the first response', () => {
    const inventoryApi = createClientMock();
    inventoryApi.getEntityDetails.mockImplementationOnce(() => new Promise<never>(() => {}));

    const { result } = renderUseEntitySparklines(inventoryApi);

    expect(result.current.sourceProblems).toEqual([]);
  });

  it('keeps the series and reports a failed query of the response as a source problem, without a toast', async () => {
    const inventoryApi = createClientMock();
    const response = await respondWith(buildTimeseries(PAGE_1));
    inventoryApi.getEntityDetails.mockResolvedValueOnce({
      ...response,
      queries: [
        {
          indexPattern: 'metrics-system.*-*',
          engine: 'TS',
          esql: 'TS metrics-system.*-*',
          params: [],
          rowCount: 0,
          took: null,
          documentsFound: null,
          valuesLoaded: null,
          rowsEmitted: null,
          cpuNanos: null,
          driverNanos: null,
          bytesRead: null,
          shards: null,
          isPartial: null,
          error: { kind: 'failed', status: 500, reason: 'circuit_breaking_exception' },
        },
      ],
    });
    const { result, services } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    expect(result.current).toMatchObject({
      data: buildTimeseries(PAGE_1),
      loading: false,
      error: undefined,
      sourceProblems: [
        { indexPattern: 'metrics-system.*-*', status: 500, reason: 'circuit_breaking_exception' },
      ],
    });
    expect(services.notifications.toasts.addError).not.toHaveBeenCalled();
  });

  it('reports a partial probe of the response as possibly incomplete metric trends', async () => {
    const inventoryApi = createClientMock();
    const response = await respondWith(buildTimeseries(PAGE_1));
    inventoryApi.getEntityDetails.mockResolvedValueOnce({
      ...response,
      probes: [
        {
          indexPattern: 'metrics-system.*-*',
          esql: 'TS metrics-system.*-* | LIMIT 1',
          params: [],
          outcome: 'time_series',
          took: null,
          documentsFound: null,
          valuesLoaded: null,
          rowsEmitted: null,
          cpuNanos: null,
          driverNanos: null,
          bytesRead: null,
          shards: null,
          isPartial: true,
          error: null,
        },
      ],
    });
    const { result } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    expect(result.current.sourceProblems).toEqual([
      {
        indexPattern: 'metrics-system.*-*',
        status: null,
        reason:
          'partial result: some shards or clusters did not answer, so metric trends may be incomplete',
      },
    ]);
  });

  it('does not show an error toast when unmounted while the request is in flight', async () => {
    const inventoryApi = createClientMock();
    inventoryApi.getEntityDetails.mockImplementationOnce(
      (_type, _request, { signal } = {}) =>
        new Promise<DetailsResponse>((_, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('The operation was aborted')));
        })
    );
    const { unmount, services } = renderUseEntitySparklines(inventoryApi);

    unmount();
    await flushRequests();

    expect(services.notifications.toasts.addError).not.toHaveBeenCalled();
  });

  it('skips a row without an entity id', () => {
    const inventoryApi = createClientMock();
    const visibleRows = [{ ...PAGE_1[0], 'entity.id': null }, PAGE_1[1]];

    renderUseEntitySparklines(inventoryApi, { visibleRows });

    const [[, request]] = inventoryApi.getEntityDetails.mock.calls;
    expect(request.entities).toEqual([{ 'host.id': 'id-1', 'host.name': 'host-1' }]);
  });

  it('sends a null identity value as null', () => {
    const inventoryApi = createClientMock();
    const { 'host.id': _hostId, ...rowWithoutHostId } = PAGE_1[0];
    const visibleRows = [{ ...PAGE_1[1], 'host.id': null }, rowWithoutHostId];

    renderUseEntitySparklines(inventoryApi, { visibleRows });

    const [[, request]] = inventoryApi.getEntityDetails.mock.calls;
    expect(request.entities).toEqual([
      { 'host.id': null, 'host.name': 'host-1' },
      { 'host.id': null, 'host.name': 'host-0' },
    ]);
  });

  it('makes no request for an invalid range or without metric columns', () => {
    const inventoryApi = createClientMock();
    const listWithoutMetrics = {
      ...LIST,
      columns: LIST.columns.filter(({ kind }) => kind !== 'metric'),
    };

    renderUseEntitySparklines(inventoryApi, { list: listWithoutMetrics });

    const { useEntityInventorySearch } = searchContext;
    jest.spyOn(searchContext, 'useEntityInventorySearch').mockImplementation(() => ({
      ...useEntityInventorySearch(),
      dateRange: { from: 'now-5x', to: 'now' },
    }));
    renderUseEntitySparklines(inventoryApi);

    expect(inventoryApi.getEntityDetails).not.toHaveBeenCalled();
  });
});
