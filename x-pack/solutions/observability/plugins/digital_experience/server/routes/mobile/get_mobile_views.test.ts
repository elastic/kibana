/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { LOCAL_INDICES } from '../../../common/indices';
import { CRASH_DELAY_MS } from '../../../common/mobile/crash_time';
import { getMobileViews } from './get_mobile_views';

const HOUR = 60 * 60 * 1000;
const START = 40 * 24 * HOUR;
const END = START + 3 * HOUR;

const search = () => ({
  indices: LOCAL_INDICES,
  filters: { serviceName: 'shop-mobile' },
  start: START,
  end: END,
  environment: 'production',
  timeZone: 'UTC',
  logger: loggingSystemMock.createLogger(),
});

const run = async (rows: Array<Record<string, unknown>>) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  const response = await getMobileViews({
    ...search(),
    esClient,
  });
  return { client, response };
};

describe('getMobileViews', () => {
  it('reads the four tables in parallel', async () => {
    const { client, response } = await run([
      { screen: 'Checkout', loads: 30, users: 4, errors: 3, average_load_ms: 812, crashes: 2 },
    ]);

    expect(client.esql.query).toHaveBeenCalledTimes(4);
    // The crashes read the reports sent up to a day after the range, then keep its crashes
    const ranges = client.esql.query.mock.calls.map(
      ([request]) =>
        (request.filter as { bool: { filter: Array<{ range?: unknown }> } }).bool.filter[0]
    );
    expect(ranges.slice(0, 3)).toEqual(
      Array(3).fill({ range: { '@timestamp': { gte: START, lt: END, format: 'epoch_millis' } } })
    );
    expect(ranges[3]).toEqual({
      range: { '@timestamp': { gte: START, lt: END + CRASH_DELAY_MS, format: 'epoch_millis' } },
    });
    expect(response).toEqual({
      byUsage: [{ screen: 'Checkout', loads: 30, users: 4 }],
      byErrors: [{ screen: 'Checkout', errors: 3, loads: 30, errorRate: 0.1 }],
      slowest: [{ screen: 'Checkout', loads: 30, averageLoadTimeMs: 812 }],
      crashes: [{ screen: 'Checkout', crashes: 2 }],
      failedTables: [],
    });
  });

  it('answers empty lists for an app that sends no screens', async () => {
    const { response } = await run([]);

    expect(response).toEqual({
      byUsage: [],
      byErrors: [],
      slowest: [],
      crashes: [],
      failedTables: [],
    });
  });

  it('keeps the other tables when one query fails, and lists the failed one', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([{ screen: 'Checkout', loads: 30, users: 4 }]) as never)
      .mockRejectedValueOnce(new Error('circuit_breaking_exception'))
      .mockResolvedValue(esqlResponse([]) as never);
    const params = { ...search(), esClient };

    const response = await getMobileViews(params);

    expect(response).toMatchObject({
      byUsage: [{ screen: 'Checkout', loads: 30, users: 4 }],
      byErrors: [],
      failedTables: ['byErrors'],
    });
    expect(params.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('circuit_breaking_exception')
    );
  });

  it('fails when every table fails', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockRejectedValue(new Error('timeout'));

    await expect(getMobileViews({ ...search(), esClient })).rejects.toThrow('timeout');
  });
});
