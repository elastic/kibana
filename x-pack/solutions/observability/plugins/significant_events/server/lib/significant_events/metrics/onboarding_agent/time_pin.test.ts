/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { pinEsqlToTime, pinQueryText } from './time_pin';

describe('time pin', () => {
  it('rewrites NOW() and adds the as_of guard to every ES|QL query', async () => {
    const query = jest.fn().mockResolvedValue({ columns: [], values: [] });
    const fieldCaps = jest.fn();
    const client = { esql: { query }, fieldCaps } as unknown as ElasticsearchClient;
    const pinned = pinEsqlToTime(client, '2026-04-21T00:00:00Z');
    await pinned.esql.query({ query: 'FROM x | WHERE @timestamp > NOW() - 1 hour | STATS c = COUNT(*)' });
    expect(query).toHaveBeenCalledWith(
      {
        query: 'FROM x | WHERE @timestamp > TO_DATETIME("2026-04-21T00:00:00.000Z") - 1 hour | STATS c = COUNT(*)',
        filter: { range: { '@timestamp': { lt: '2026-04-21T00:00:00.000Z' } } },
      },
      undefined
    );
    expect(pinned.fieldCaps).toBe(fieldCaps);
  });

  it('keeps an existing filter next to the guard', async () => {
    const query = jest.fn().mockResolvedValue({});
    const pinned = pinEsqlToTime({ esql: { query } } as unknown as ElasticsearchClient, '2026-04-21T00:00:00Z');
    await pinned.esql.query({ query: 'FROM x', filter: { term: { a: 1 } } } as never);
    expect(query.mock.calls[0][0].filter).toEqual({
      bool: { filter: [{ term: { a: 1 } }, { range: { '@timestamp': { lt: '2026-04-21T00:00:00.000Z' } } }] },
    });
  });

  it('rewrites every spelling of NOW()', () => {
    expect(pinQueryText('now() now ( ) NOW()', '2026-04-21T00:00:00Z')).not.toMatch(/now/i);
  });
});
