/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import {
  findNonColumnFullTextArguments,
  findOverBroadMatchPredicates,
  renderNonColumnFullTextArgumentError,
  renderOverBroadMatchError,
} from '@kbn/streams-schema';
import {
  EsqlQueryValidationError,
  validateEsqlQueryForSourceOrThrow,
} from '../significant_events/validate_esql_query';

const DEFAULT_VALIDATION_TIMEOUT_MS = 30_000;

/**
 * Parses the query, requires FROM to be the source view, rejects over-broad and
 * non-column full-text predicates, then executes it with LIMIT 0.
 */
export const validateDetectionEsql = async ({
  esqlQuery,
  viewName,
  esClient,
  signal,
  requestTimeoutMs = DEFAULT_VALIDATION_TIMEOUT_MS,
}: {
  esqlQuery: string;
  viewName: string;
  esClient: ElasticsearchClient;
  signal?: AbortSignal;
  requestTimeoutMs?: number;
}): Promise<void> => {
  validateEsqlQueryForSourceOrThrow({ esqlQuery, viewName });

  const nonColumnArguments = findNonColumnFullTextArguments(esqlQuery);
  if (nonColumnArguments.length > 0) {
    throw new EsqlQueryValidationError(renderNonColumnFullTextArgumentError(nonColumnArguments));
  }

  const overBroad = findOverBroadMatchPredicates(esqlQuery);
  if (overBroad.length > 0) {
    throw new EsqlQueryValidationError(renderOverBroadMatchError(overBroad));
  }

  try {
    await esClient.esql.query(
      { query: `${esqlQuery}\n| LIMIT 0`, format: 'json' },
      { signal, requestTimeout: requestTimeoutMs }
    );
  } catch (error) {
    if (error instanceof EsqlQueryValidationError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new EsqlQueryValidationError(`ES|QL query failed: ${message}`);
  }
};
