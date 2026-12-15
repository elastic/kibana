/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { KNOWLEDGE_INDICATORS_DATA_STREAM } from './data_stream';
import { QUERY_TYPE } from './fields';

/** Removes every stored STATS query revision; STATS is no longer a query type. */
export const deleteLegacyStatsQueries = async ({
  esClient,
  logger,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<void> => {
  const { deleted = 0 } = await esClient.deleteByQuery({
    index: KNOWLEDGE_INDICATORS_DATA_STREAM,
    query: { term: { [QUERY_TYPE]: 'stats' } },
    conflicts: 'proceed',
    ignore_unavailable: true,
  });

  if (deleted > 0) {
    logger.info(`Deleted ${deleted} revision(s) of legacy STATS query knowledge indicators`);
  }
};
