/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IChangeHistoryClient } from '@kbn/change-history';
import type { CoreStart } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ChangeHistoryClientPool } from './change_history_pool';

const RULES = { module: 'alerting', dataset: 'rules' };

const setup = (initialize: IChangeHistoryClient['initialize']) => {
  const internalEsClient = elasticsearchServiceMock.createElasticsearchClient();
  const userProfileService = {} as CoreStart['userProfile'];
  const createClient = jest.fn(
    () => ({ initialize: jest.fn(initialize) }) as unknown as IChangeHistoryClient
  );
  const pool = new ChangeHistoryClientPool({
    logger: loggerMock.create(),
    kibanaVersion: '9.4.0',
    internalEsClient,
    userProfileService,
    createClient,
  });
  return { pool, createClient, internalEsClient, userProfileService };
};

describe('ChangeHistoryClientPool', () => {
  it('initializes a client with the internal client and user profiles', async () => {
    const { pool, createClient, internalEsClient, userProfileService } = setup(async () => {});

    const client = await pool.get(RULES);

    expect(createClient).toHaveBeenCalledWith(RULES);
    expect(client.initialize).toHaveBeenCalledWith(internalEsClient, { userProfileService });
  });

  it('reuses one client per module and dataset, including concurrent requests', async () => {
    const { pool, createClient } = setup(async () => {});

    const [first, second] = await Promise.all([pool.get(RULES), pool.get(RULES)]);
    const third = await pool.get(RULES);
    const other = await pool.get({ module: 'alerting', dataset: 'connectors' });

    expect(first).toBe(second);
    expect(first).toBe(third);
    expect(other).not.toBe(first);
    expect(createClient).toHaveBeenCalledTimes(2);
  });

  it('does not confuse scopes whose joined names collide', async () => {
    const { pool } = setup(async () => {});

    const first = await pool.get({ module: 'a|b', dataset: 'c' });
    const second = await pool.get({ module: 'a', dataset: 'b|c' });

    expect(first).not.toBe(second);
  });

  it('retries initialization after a failure', async () => {
    const initialize = jest
      .fn<Promise<void>, []>()
      .mockRejectedValueOnce(new Error('cluster unavailable'))
      .mockResolvedValue(undefined);
    const { pool, createClient } = setup(initialize);

    await expect(pool.get(RULES)).rejects.toThrow(/alerting.*rules/);
    const client = await pool.get(RULES);

    expect(createClient).toHaveBeenCalledTimes(2);
    expect(await pool.get(RULES)).toBe(client);
  });
});
