/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { deleteLegacyStatsQueries } from './delete_legacy_stats_queries';

describe('deleteLegacyStatsQueries', () => {
  it('deletes only the STATS revisions', async () => {
    const deleteByQuery = jest.fn().mockResolvedValue({ deleted: 3 });
    const esClient = { deleteByQuery } as unknown as ElasticsearchClient;

    await deleteLegacyStatsQueries({ esClient, logger: loggerMock.create() });

    expect(deleteByQuery).toHaveBeenCalledTimes(1);
    expect(deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.significant_events-knowledge_indicators',
        query: { term: { 'query.query_type': 'stats' } },
      })
    );
  });
});
