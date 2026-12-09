/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlNamedValue, QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';
import {
  DEFAULT_AI_INDEX_QUERY_LIMIT,
  MAX_AI_INDEX_QUERY_RESPONSE_BYTES,
} from '../../common/constants';
import type {
  AiIndexDest,
  QueryAiIndicesRequest,
  QueryAiIndicesResponse,
} from '../../common/http_api/ai_indices';
import { buildAiIndexReadFilter } from '../../common/space_filter';
import { validateQueryAiIndicesRequest } from '../../common/validation';
import { applyLimit } from './apply_limit';
import { AiIndexQueryResponseTooLargeError, InvalidAiIndexQueryError } from './errors';
import { applyKiLifecycle } from './ki_lifecycle';

export interface QueryAiIndicesParams extends QueryAiIndicesRequest {
  esClient: ElasticsearchClient;
  spaceId: string;
  /** Registered AI index dests; a query reading one gets the lifecycle pipeline applied. */
  aiIndexDests?: AiIndexDest[];
}

export interface ExecuteAiIndexQueryParams extends QueryAiIndicesParams {
  allowPartialResults?: boolean;
  /**
   * Narrows the documents the query reads, on top of the space and user filters. Elasticsearch
   * applies it before the query runs, so the lifecycle pipeline only sees what it lets through. It
   * has to keep or drop every revision of a Knowledge Indicator together.
   */
  filter?: QueryDslQueryContainer;
}

/**
 * Runs server-constructed ES|QL with server-owned lifecycle filters, space and user filters, and
 * row cap without enforcing public `_query` request-size bounds. Callers must validate inputs.
 */
export const executeAiIndexQuery = async ({
  esClient,
  spaceId,
  query,
  params,
  limit,
  user_id: userId,
  aiIndexDests = [],
  allowPartialResults = true,
  filter,
}: ExecuteAiIndexQueryParams): Promise<QueryAiIndicesResponse> => {
  const namedParams: EsqlNamedValue[] = Object.entries(params ?? {}).map(([name, value]) => ({
    [name]: value,
  }));
  const readFilter = buildAiIndexReadFilter({ spaceId, userId });

  try {
    const { columns, values } = await esClient.esql.query(
      {
        query: applyLimit(
          applyKiLifecycle(query, aiIndexDests),
          limit ?? DEFAULT_AI_INDEX_QUERY_LIMIT
        ),
        filter: filter ? { bool: { filter: [readFilter, filter] } } : readFilter,
        drop_null_columns: true,
        allow_partial_results: allowPartialResults,
        ...(namedParams.length > 0 ? { params: namedParams } : {}),
      },
      { maxResponseSize: MAX_AI_INDEX_QUERY_RESPONSE_BYTES }
    );
    return { columns, values };
  } catch (error) {
    if (isMaximumResponseSizeExceededError(error)) {
      throw new AiIndexQueryResponseTooLargeError(MAX_AI_INDEX_QUERY_RESPONSE_BYTES);
    }
    throw error;
  }
};

/**
 * Runs caller-supplied ES|QL with server-owned lifecycle filters, space and user filters, and
 * row cap. `allow_partial_results` may silently drop failed shards.
 */
export const queryAiIndices = async (
  request: QueryAiIndicesParams
): Promise<QueryAiIndicesResponse> => {
  const { query, params, limit, user_id: userId } = request;
  const validationError = validateQueryAiIndicesRequest({ query, params, limit, user_id: userId });
  if (validationError) {
    throw new InvalidAiIndexQueryError(validationError);
  }
  return executeAiIndexQuery(request);
};
