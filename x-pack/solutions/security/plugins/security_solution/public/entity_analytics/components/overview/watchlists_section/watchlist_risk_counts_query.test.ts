/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fetchWatchlistRiskCounts } from './watchlist_risk_counts_query';

describe('watchlist risk counts', () => {
  it('adds members a resolved entity gains from its aliases to the main entities own members', async () => {
    const runQuery = jest
      .fn()
      .mockResolvedValueOnce([
        { watchlist_id: 'w1', level: 'Critical', n: 2 },
        { watchlist_id: 'w1', level: 'Low', n: 1 },
      ])
      .mockResolvedValueOnce([
        { watchlist_id: 'w1', level: 'Critical', n: 1 },
        { watchlist_id: 'w2', level: 'High', n: 4 },
      ]);

    const counts = await fetchWatchlistRiskCounts(
      { namespace: 'default', concreteEntityIndexName: '.entities-latest-default' },
      runQuery
    );

    expect(counts).toEqual({ w1: { Critical: 3, Low: 1 }, w2: { High: 4 } });
  });

  it('rejects when a query fails, so no partial counts are shown', async () => {
    const runQuery = jest.fn().mockRejectedValue(new Error('too many groups'));

    await expect(
      fetchWatchlistRiskCounts({ namespace: 'default', concreteEntityIndexName: 'idx' }, runQuery)
    ).rejects.toThrow('too many groups');
  });
});
