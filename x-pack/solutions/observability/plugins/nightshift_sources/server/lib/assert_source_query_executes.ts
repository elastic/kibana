/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest } from '@hapi/boom';
import type { ElasticsearchClient } from '@kbn/core/server';
import {
  getSourceCommandQuery,
  getTimestampColumnProblem,
  hasMultipleSourceIndices,
} from '@kbn/nightshift-shared';
import { isEsqlUnknownIndexError, isEsqlVerificationError, toBoom } from './es_errors';
import { getQueryNotExecutableMessage } from './error_messages';

// ES|QL answers a wildcard that matches nothing with a single placeholder column of this name.
const ESQL_EMPTY_RELATION_COLUMN = '<no-fields>';

// Trailing `--` / `//` on the stored query would swallow `| LIMIT 0` if it sat on the same line.
const appendLimitZero = (query: string): string => `${query}\n| LIMIT 0`;

const isEmptyRelation = (columns: ReadonlyArray<{ name: string }>): boolean =>
  columns.every(({ name }) => name === ESQL_EMPTY_RELATION_COLUMN);

/**
 * True when nothing exists yet behind the query's source command. A concrete name that does not
 * exist fails with "Unknown index"; a wildcard that matches nothing succeeds with an empty
 * relation. Either way there is no schema to validate `WHERE` against, and that is not the
 * source's fault. Other verification failures mean indices exist; anything else (403, 5xx) is
 * rethrown so callers can tell "could not look" from "looked and found nothing".
 */
export const hasNoIndicesBehind = async ({
  esClient,
  esql,
}: {
  esClient: ElasticsearchClient;
  esql: string;
}): Promise<boolean> => {
  try {
    const { columns = [] } = await esClient.esql.query({
      query: appendLimitZero(getSourceCommandQuery(esql)),
      format: 'json',
    });
    return isEmptyRelation(columns);
  } catch (error) {
    if (isEsqlVerificationError(error)) {
      // One missing concrete name is not an empty relation when other sources may exist.
      return isEsqlUnknownIndexError(error) && !hasMultipleSourceIndices(esql);
    }
    throw error;
  }
};

/**
 * Runs `<esql> | LIMIT 0` as the current user and refuses a query whose output has no usable
 * `@timestamp`. A query over indices that do not exist yet is accepted with `indexExists: false`,
 * which also means field names in `WHERE` and the `@timestamp` column are only checked once data
 * exists.
 */
export const assertSourceQueryExecutes = async ({
  esClient,
  esql,
}: {
  esClient: ElasticsearchClient;
  esql: string;
}): Promise<{ indexExists: boolean }> => {
  const { indexExists, columns } = await runLimitZero({ esClient, esql });
  const timestampProblem = indexExists ? getTimestampColumnProblem(columns) : undefined;
  if (timestampProblem) {
    throw badRequest(timestampProblem);
  }
  return { indexExists };
};

const runLimitZero = async ({
  esClient,
  esql,
}: {
  esClient: ElasticsearchClient;
  esql: string;
}): Promise<{ indexExists: boolean; columns: Array<{ name: string; type: string }> }> => {
  try {
    const { columns = [] } = await esClient.esql.query({
      query: appendLimitZero(esql),
      format: 'json',
    });
    return { indexExists: !isEmptyRelation(columns), columns };
  } catch (error) {
    if (isEsqlUnknownIndexError(error)) {
      if (hasMultipleSourceIndices(esql)) {
        throw toBoom(error, getQueryNotExecutableMessage());
      }
      return { indexExists: false, columns: [] };
    }
    if (isEsqlVerificationError(error)) {
      try {
        if (await hasNoIndicesBehind({ esClient, esql })) {
          return { indexExists: false, columns: [] };
        }
      } catch (probeError) {
        throw toBoom(probeError, getQueryNotExecutableMessage());
      }
    }
    throw toBoom(error, getQueryNotExecutableMessage());
  }
};
