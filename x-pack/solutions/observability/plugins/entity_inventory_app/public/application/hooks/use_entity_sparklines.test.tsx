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
import type { EntityInventoryApiClient } from '../../inventory_api/client';
import { createFixtureEntityInventoryApiClient } from '../../__fixtures__/inventory_client';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../mocks';
import { SPARKLINES_LOAD_ERROR_TOAST_TITLE } from '../translations';
import { DEFAULT_TIME_RANGE } from '../constants';
import * as searchContext from '../context/search_context';
import { toAbsoluteTimeRange } from '../utils/to_absolute_time_range';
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

const getExpectedEntities = (rows: InventoryRow[]) =>
  rows.map((row) => ({ 'host.id': row['host.id'], 'host.name': row['host.name'] }));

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

const renderUseEntitySparklines = (
  inventoryApi: EntityInventoryApiClient,
  { list = LIST, visibleRows = PAGE_1 }: { list?: ListResponse; visibleRows?: InventoryRow[] } = {}
) => {
  const history = createMemoryHistory();
  const services = createAppServicesMock({ inventoryApi });

  const rendered = renderHook(
    (props: { list: ListResponse; visibleRows: InventoryRow[] }) =>
      useEntitySparklines({ entityType: 'host', ...props }),
    {
      initialProps: { list, visibleRows },
      wrapper: ({ children }) => (
        <MockEntityInventoryProvider
          entityCategory="hosts"
          services={services}
          history={history}
        >
          {children}
        </MockEntityInventoryProvider>
      ),
    }
  );
  return { ...rendered, services };
};

/** Lets the settled requests' handlers run. */
const flushRequests = () => act(async () => {});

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
      ...toAbsoluteTimeRange(DEFAULT_TIME_RANGE, now),
      entities: getExpectedEntities(PAGE_1),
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
    rerender({ list: LIST, visibleRows: PAGE_2 });
    await flushRequests();

    expect(result.current).toMatchObject({ data: buildTimeseries(PAGE_1), loading: true });

    respond(await respondWith(buildTimeseries(PAGE_2)));
    await flushRequests();

    expect(result.current).toMatchObject({ data: buildTimeseries(PAGE_2), loading: false });
  });

  it('requests a page again when going back to it', async () => {
    const inventoryApi = createClientMock();
    const { rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    rerender({ list: LIST, visibleRows: PAGE_2 });
    await flushRequests();
    rerender({ list: LIST, visibleRows: PAGE_1 });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(3);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[2];
    expect(request.entities).toEqual(getExpectedEntities(PAGE_1));
  });

  it('requests the page again when a new list arrives', async () => {
    const inventoryApi = createClientMock();
    const { rerender } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    rerender({ list: { ...LIST, columns: [...LIST.columns] }, visibleRows: PAGE_1 });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(2);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[1];
    expect(request.entities).toEqual(getExpectedEntities(PAGE_1));
  });

  it('reports a failed request with an error toast, and clears the error when the next request succeeds', async () => {
    const inventoryApi = createClientMock();
    const failWith = new Error('Request failed');
    inventoryApi.getEntityDetails.mockRejectedValueOnce(failWith);
    const { result, rerender, services } = renderUseEntitySparklines(inventoryApi);
    await flushRequests();

    expect(result.current).toMatchObject({ data: {}, loading: false, error: failWith });
    expect(services.notifications.toasts.addError).toHaveBeenCalledWith(failWith, {
      title: SPARKLINES_LOAD_ERROR_TOAST_TITLE,
    });

    inventoryApi.getEntityDetails.mockImplementationOnce(() =>
      respondWith(buildTimeseries(PAGE_2))
    );
    rerender({ list: LIST, visibleRows: PAGE_2 });
    await flushRequests();

    expect(inventoryApi.getEntityDetails).toHaveBeenCalledTimes(2);
    const [, request] = inventoryApi.getEntityDetails.mock.calls[1];
    expect(request.entities).toEqual(getExpectedEntities(PAGE_2));
    expect(result.current).toMatchObject({
      data: buildTimeseries(PAGE_2),
      loading: false,
      error: undefined,
    });
    expect(services.notifications.toasts.addError).toHaveBeenCalledTimes(1);
  });

  it('skips a row without an entity id', () => {
    const inventoryApi = createClientMock();
    const visibleRows = [{ ...PAGE_1[0], 'entity.id': null }, PAGE_1[1]];

    renderUseEntitySparklines(inventoryApi, { visibleRows });

    const [[, request]] = inventoryApi.getEntityDetails.mock.calls;
    expect(request.entities).toEqual(getExpectedEntities([PAGE_1[1]]));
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
