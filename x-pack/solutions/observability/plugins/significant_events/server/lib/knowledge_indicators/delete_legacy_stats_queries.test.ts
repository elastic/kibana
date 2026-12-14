/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { deleteLegacyStatsQueries } from './delete_legacy_stats_queries';

const STATS_TERM = { term: { 'query.query_type': 'stats' } };

const createEsClient = ({ count, identities }: { count: number; identities: string[][] }) => {
  const client = {
    count: jest.fn().mockResolvedValue({ count }),
    esql: { query: jest.fn().mockResolvedValue({ values: identities }) },
    deleteByQuery: jest.fn().mockResolvedValue({ deleted: 1 }),
  };
  return { client, esClient: client as unknown as ElasticsearchClient };
};

describe('deleteLegacyStatsQueries', () => {
  const logger = loggerMock.create();

  it('does nothing when no STATS revision is stored', async () => {
    const { client, esClient } = createEsClient({ count: 0, identities: [] });

    await deleteLegacyStatsQueries({ esClient, logger });

    expect(client.esql.query).not.toHaveBeenCalled();
    expect(client.deleteByQuery).not.toHaveBeenCalled();
  });

  it('deletes the whole history of a query whose latest revision is STATS, then the leftover STATS revisions', async () => {
    const { client, esClient } = createEsClient({
      count: 3,
      identities: [['default', 'source-1', 'query-1']],
    });

    await deleteLegacyStatsQueries({ esClient, logger });

    const [[wholeHistory], [leftovers]] = client.deleteByQuery.mock.calls;
    expect(wholeHistory.query.bool.should).toEqual([
      {
        bool: {
          filter: [
            { term: { 'kibana.space_ids': 'default' } },
            { term: { 'source.id': 'source-1' } },
            { term: { id: 'query-1' } },
          ],
        },
      },
    ]);
    expect(leftovers.query).toEqual(STATS_TERM);
  });
});
