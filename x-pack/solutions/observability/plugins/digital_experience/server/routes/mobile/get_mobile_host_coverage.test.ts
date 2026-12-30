/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { MOBILE_HOST_TRACES_ROWS } from '../../../common/mobile/network';
import { OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { timeFilter } from '../../lib/esql';
import { getMobileHostCoverage } from './get_mobile_host_coverage';

const START = Date.parse('2026-01-01T00:00:00.000Z');
const END = Date.parse('2026-01-02T00:00:00.000Z');
const FILTERS: MobilePanelFilters = {
  serviceName: 'shop-mobile',
  filters: { os: [{ value: 'Android', exclude: false }] },
};

const row = (trace: string, host: string, overrides: Record<string, unknown> = {}) => ({
  trace_id: trace,
  host,
  request_cluster: '',
  first_seen: '2026-01-01T10:00:00.000Z',
  last_seen: '2026-01-01T10:00:05.000Z',
  ...overrides,
});

const backend = (...traces: string[]) =>
  ({
    aggregations: {
      traces: {
        buckets: traces.map((key) => ({ key, doc_count: 3, transactions: { doc_count: 1 } })),
      },
    },
  }) as never;

const setup = (rows: Array<Record<string, unknown>>) => {
  const { client, esClient } = createTracedEsClientMock();
  const getBackendIndices = jest.fn(async () => 'traces-apm*,traces-*.otel-*');
  client.esql.query.mockResolvedValue(esqlResponse(rows));
  const run = (options: { kuery?: string; timeZone?: string } = {}) =>
    getMobileHostCoverage({
      esClient,
      logger: loggingSystemMock.createLogger(),
      getBackendIndices,
      indices: [OTEL_TRACES_INDEX, `eu-west:${OTEL_TRACES_INDEX}`],
      filters: FILTERS,
      start: START,
      end: END,
      environment: 'production',
      ...options,
    });
  return { client, getBackendIndices, run };
};

describe('getMobileHostCoverage', () => {
  it('counts each trace once per host, and the traces with a backend span as reached', async () => {
    const { client, run } = setup([
      row('a', 'api.shop.test'),
      row('a', 'cdn.vendor.test'),
      row('b', 'api.shop.test'),
    ]);
    client.search.mockResolvedValue(backend('a'));

    await expect(run()).resolves.toEqual({
      isTruncated: false,
      hosts: [
        { host: 'api.shop.test', checked: 2, reached: 1, unchecked: 0 },
        { host: 'cdn.vendor.test', checked: 1, reached: 1, unchecked: 0 },
      ],
    });
  });

  it("reads the requests of the page's filters, the tab's KQL query and the time range, as ES|QL", async () => {
    const { client, run } = setup([]);

    await run({ kuery: 'attributes.server.address : "api.shop.test"', timeZone: 'Europe/Madrid' });

    const [[request]] = client.esql.query.mock.calls;
    expect(request.filter).toEqual(timeFilter(START, END, undefined));
    expect(request.time_zone).toBe('Europe/Madrid');
    expect(request.query).toContain(
      '| WHERE KQL("attributes.server.address : \\"api.shop.test\\"")'
    );
    expect(request.query).toContain('BY trace_id, host, request_cluster');
    expect(request.query).toContain(`LIMIT ${MOBILE_HOST_TRACES_ROWS + 1}`);
  });

  it('looks for no backend spans when there is no trace', async () => {
    const { client, getBackendIndices, run } = setup([]);

    await expect(run()).resolves.toEqual({ hosts: [], isTruncated: false });
    expect(getBackendIndices).not.toHaveBeenCalled();
    expect(client.search).not.toHaveBeenCalled();
  });

  it("leaves the app's own spans out of the backend count", async () => {
    const { client, run } = setup([row('a', 'api.shop.test')]);
    client.search.mockResolvedValue(backend('a'));

    await run();

    const [[search]] = client.search.mock.calls;
    expect(JSON.stringify(search?.query?.bool?.must_not)).toContain('"service.name":"shop-mobile"');
  });

  it("looks for a remote cluster's traces in that cluster's backend indices", async () => {
    const { client, run } = setup([
      row('a', 'api.shop.test'),
      row('b', 'api.shop.test', { request_cluster: 'eu-west' }),
    ]);
    client.search.mockImplementation((async ({ index }: { index: string }) =>
      backend(index.startsWith('eu-west:') ? 'b' : 'a')) as never);

    await expect(run()).resolves.toMatchObject({
      hosts: [{ host: 'api.shop.test', checked: 2, reached: 2, unchecked: 0 }],
    });
    expect(client.search.mock.calls.map(([request]) => request?.index).sort()).toEqual([
      'eu-west:traces-apm*,eu-west:traces-*.otel-*',
      'traces-apm*,traces-*.otel-*',
    ]);
  });

  it('counts a trace unchecked when the backend search fails, and keeps the hosts', async () => {
    const { client, run } = setup([row('a', 'api.shop.test')]);
    client.search.mockRejectedValue(new Error('search failed'));

    await expect(run()).resolves.toEqual({
      isTruncated: false,
      hosts: [{ host: 'api.shop.test', checked: 0, reached: 0, unchecked: 1 }],
    });
  });

  it('says when the application has more traces than it reads, and counts the ones it reads', async () => {
    const rows = Array.from({ length: MOBILE_HOST_TRACES_ROWS + 1 }, (_, index) =>
      row(`t${String(index).padStart(6, '0')}`, 'api.shop.test')
    );
    const { client, run } = setup(rows);
    client.search.mockResolvedValue(backend());

    const { hosts, isTruncated } = await run();

    expect(isTruncated).toBe(true);
    expect(hosts).toEqual([
      { host: 'api.shop.test', checked: MOBILE_HOST_TRACES_ROWS, reached: 0, unchecked: 0 },
    ]);
  });
});
