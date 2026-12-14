/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { KNOWLEDGE_INDICATORS_DATA_STREAM } from './data_stream';
import { ID, KI_TYPE_QUERY, QUERY_TYPE, SOURCE_ID, SPACE_IDS, TIMESTAMP, TYPE } from './fields';

const LEGACY_STATS_QUERY_TYPE = 'stats';
const MAX_IDENTITIES = 10000;
const DELETE_BATCH_SIZE = 500;

const IS_LEGACY_STATS: QueryDslQueryContainer = {
  term: { [QUERY_TYPE]: LEGACY_STATS_QUERY_TYPE },
};

interface QueryIdentity {
  space: string;
  sourceId: string;
  id: string;
}

// Deleting only the STATS revisions would resurface an older non-STATS revision of the same
// query, so a query whose latest revision is STATS loses its whole history.
const LATEST_IS_STATS_ESQL = `FROM ${KNOWLEDGE_INDICATORS_DATA_STREAM}
| WHERE ${TYPE} == "${KI_TYPE_QUERY}"
| STATS latest = MAX(${TIMESTAMP}), latest_stats = MAX(${TIMESTAMP}) WHERE ${QUERY_TYPE} == "${LEGACY_STATS_QUERY_TYPE}" BY space = ${SPACE_IDS}, source_id = ${SOURCE_ID}, ${ID}
| WHERE latest_stats == latest AND space IS NOT NULL
| KEEP space, source_id, ${ID}
| LIMIT ${MAX_IDENTITIES}`;

const findQueriesWithLatestStatsRevision = async (
  esClient: ElasticsearchClient
): Promise<QueryIdentity[]> => {
  const { values } = await esClient.esql.query({ query: LATEST_IS_STATS_ESQL, format: 'json' });
  return values.map(([space, sourceId, id]) => ({
    space: String(space),
    sourceId: String(sourceId),
    id: String(id),
  }));
};

const deleteMatching = async (
  esClient: ElasticsearchClient,
  query: QueryDslQueryContainer
): Promise<number> => {
  const { deleted = 0 } = await esClient.deleteByQuery({
    index: KNOWLEDGE_INDICATORS_DATA_STREAM,
    query,
    conflicts: 'proceed',
    ignore_unavailable: true,
  });
  return deleted;
};

/** Removes every stored STATS query knowledge indicator; STATS is no longer a query type. */
export const deleteLegacyStatsQueries = async ({
  esClient,
  logger,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<void> => {
  const { count } = await esClient.count({
    index: KNOWLEDGE_INDICATORS_DATA_STREAM,
    query: IS_LEGACY_STATS,
    ignore_unavailable: true,
  });
  if (count === 0) {
    return;
  }

  const identities = await findQueriesWithLatestStatsRevision(esClient);

  let deleted = 0;
  for (let start = 0; start < identities.length; start += DELETE_BATCH_SIZE) {
    deleted += await deleteMatching(esClient, {
      bool: {
        filter: [{ term: { [TYPE]: KI_TYPE_QUERY } }],
        minimum_should_match: 1,
        should: identities
          .slice(start, start + DELETE_BATCH_SIZE)
          .map(({ space, sourceId, id }) => ({
            bool: {
              filter: [
                { term: { [SPACE_IDS]: space } },
                { term: { [SOURCE_ID]: sourceId } },
                { term: { [ID]: id } },
              ],
            },
          })),
      },
    });
  }

  // Left over: STATS revisions shadowed by a newer revision or a tombstone.
  deleted += await deleteMatching(esClient, IS_LEGACY_STATS);

  logger.info(`Deleted ${deleted} revision(s) of legacy STATS query knowledge indicators`);
};
