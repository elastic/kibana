/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { createHttpEntityInventoryApiClient } from './http_client';
import type {
  AttributeValuesResponse,
  DetailsResponse,
  GetTypesResponse,
  ListResponse,
  ListTimings,
} from '@kbn/entity-inventory-plugin/common';

const TYPES_RESPONSE: GetTypesResponse = { types: [] };

const TIMINGS: ListTimings = {
  definitionMs: 0,
  planningMs: 0,
  probesMs: 0,
  queriesMs: 0,
  processingMs: 0,
  totalMs: 0,
};

const LIST_RESPONSE: ListResponse = {
  columns: [{ name: 'entity.id', kind: 'id' }],
  rows: [{ 'entity.id': 'host:a' }],
  provenance: {},
  truncated: false,
  queries: [],
  probes: [],
  timings: TIMINGS,
  unavailableColumns: [],
  unsupportedMetrics: [],
};

const DETAILS_RESPONSE: DetailsResponse = {
  timeseries: { 'host:a': { cpu: [{ x: '2026-10-30T10:00:00.000Z', y: 0.5 }] } },
  truncated: false,
  queries: [],
  probes: [],
  timings: TIMINGS,
  unsupportedMetrics: [],
};

const setup = () => {
  const { http } = coreMock.createStart();
  const client = createHttpEntityInventoryApiClient(http);
  return { http, client };
};

describe('createHttpEntityInventoryApiClient', () => {
  it('reads the types from GET /internal/entity_inventory/types with the given signal', async () => {
    const { http, client } = setup();
    http.fetch.mockResolvedValue(TYPES_RESPONSE);
    const { signal } = new AbortController();

    await expect(client.getTypes({ signal })).resolves.toEqual(TYPES_RESPONSE);

    expect(http.fetch).toHaveBeenCalledTimes(1);
    expect(http.fetch).toHaveBeenCalledWith(
      '/internal/entity_inventory/types',
      expect.objectContaining({ method: 'GET', signal, body: undefined })
    );
  });

  it('lists the entities of the type with a body of only from and to, and the given signal', async () => {
    const { http, client } = setup();
    http.fetch.mockResolvedValue(LIST_RESPONSE);
    const { signal } = new AbortController();
    const from = '2026-10-30T10:00:00.000Z';
    const to = '2026-10-30T10:15:00.000Z';

    await expect(client.getEntities('k8s.deployment', { from, to }, { signal })).resolves.toEqual(
      LIST_RESPONSE
    );

    expect(http.fetch).toHaveBeenCalledTimes(1);
    expect(http.fetch).toHaveBeenCalledWith(
      '/internal/entity_inventory/entities/k8s.deployment/_list',
      expect.objectContaining({ method: 'POST', signal, body: JSON.stringify({ from, to }) })
    );
  });

  it('posts the details request of a type to POST /internal/entity_inventory/entities/{type}/_details with the given body and signal', async () => {
    const { http, client } = setup();
    http.fetch.mockResolvedValue(DETAILS_RESPONSE);
    const { signal } = new AbortController();
    const body = {
      from: '2026-10-30T10:00:00.000Z',
      to: '2026-10-30T10:15:00.000Z',
      entities: [{ 'host.name': 'a' }, { 'host.name': null }],
    };

    await expect(client.getEntityDetails('host', body, { signal })).resolves.toEqual(
      DETAILS_RESPONSE
    );

    expect(http.fetch).toHaveBeenCalledTimes(1);
    expect(http.fetch).toHaveBeenCalledWith(
      '/internal/entity_inventory/entities/host/_details',
      expect.objectContaining({ method: 'POST', signal, body: JSON.stringify(body) })
    );
  });

  it('reads the values of a filter from POST /internal/entity_inventory/filters/_values with the given body and signal', async () => {
    const { http, client } = setup();
    const response: AttributeValuesResponse = {
      values: ['linux'],
      invalidSelections: [],
      truncated: false,
      errors: [],
      timings: LIST_RESPONSE.timings,
    };
    http.fetch.mockResolvedValue(response);
    const { signal } = new AbortController();
    const body = {
      attribute: 'os.type',
      types: ['host'],
      filters: { 'cloud.provider': ['aws'] },
      selected: [],
      from: '2026-10-30T10:00:00.000Z',
      to: '2026-10-30T10:15:00.000Z',
    };

    await expect(client.getFilterValues(body, { signal })).resolves.toEqual(response);

    expect(http.fetch).toHaveBeenCalledTimes(1);
    expect(http.fetch).toHaveBeenCalledWith(
      '/internal/entity_inventory/filters/_values',
      expect.objectContaining({ method: 'POST', signal, body: JSON.stringify(body) })
    );
  });
});
