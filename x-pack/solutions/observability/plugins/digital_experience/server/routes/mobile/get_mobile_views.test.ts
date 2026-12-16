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
import { LOCAL_INDICES } from '../../../common/indices';
import { getMobileViews } from './get_mobile_views';

const HOUR = 60 * 60 * 1000;
const START = 40 * 24 * HOUR;
const END = START + 3 * HOUR;

const run = async (rows: Array<Record<string, unknown>>) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  const response = await getMobileViews({
    esClient,
    indices: LOCAL_INDICES,
    filters: { serviceName: 'shop-mobile' },
    start: START,
    end: END,
    environment: 'production',
    timeZone: 'UTC',
  });
  return { client, response };
};

describe('getMobileViews', () => {
  it('reads the four tables in parallel', async () => {
    const { client, response } = await run([
      { screen: 'Checkout', loads: 30, users: 4, errors: 3, average_load_ms: 812, crashes: 2 },
    ]);

    expect(client.esql.query).toHaveBeenCalledTimes(4);
    expect(response).toEqual({
      byUsage: [{ screen: 'Checkout', loads: 30, users: 4 }],
      byErrors: [{ screen: 'Checkout', errors: 3, loads: 30, errorRate: 0.1 }],
      slowest: [{ screen: 'Checkout', loads: 30, averageLoadTimeMs: 812 }],
      crashes: [{ screen: 'Checkout', crashes: 2 }],
    });
  });

  it('answers empty lists for an app that sends no screens', async () => {
    const { response } = await run([]);

    expect(response).toEqual({ byUsage: [], byErrors: [], slowest: [], crashes: [] });
  });
});
