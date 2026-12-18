/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { normalizeColumn } from '../../streams/helpers/esql';
import {
  COLLECTION_NAME_FIELD,
  DESTINATION_ID_FIELD,
  DESTINATION_ITEMS_FIELD,
  ERROR_TYPE_FIELD,
  ESQL_MAX_ROWS,
  HTTP_STATUS_CODE_FIELD,
  OUTCOME_FIELD,
  STATS_COLUMN,
  UNIT_METRICS_STREAM,
} from '../constants';
import {
  countsFailureOnce,
  filterDestinations,
  type DestinationStatsQueryParams,
} from './build_destination_stats_queries';

/**
 * The failed rate of each destination split by cause, highest first, from a plain `FROM`.
 *
 * A cause is what the exporter reported of a failed item: its outcome, the HTTP status code of the
 * response, the collection (the data stream or index) and the reason (its error type). Any of them
 * can be null: a failure of a whole request names no collection, and a document that went to the
 * failure store has no status code. Each failed item counts once, see `countsFailureOnce`, so a
 * `failure_store` row here is a document that the failure store kept, and the causes of a
 * destination add up to its failed rate.
 *
 * The time is the destination's, as in `buildElasticsearchAuthFailureBreakdownQuery`: `INLINE
 * STATS` finds the first delta of the destination before the filter. Returns at most
 * `ESQL_MAX_ROWS` rows and truncates silently.
 */
export const buildDestinationFailureCausesQuery = (
  params: DestinationStatsQueryParams
): ComposerQuery => {
  const items = normalizeColumn(DESTINATION_ITEMS_FIELD);
  const destinationId = normalizeColumn(DESTINATION_ID_FIELD);
  const collectionName = normalizeColumn(COLLECTION_NAME_FIELD);
  const errorType = normalizeColumn(ERROR_TYPE_FIELD);
  const httpStatusCode = normalizeColumn(HTTP_STATUS_CODE_FIELD);
  const outcomeField = normalizeColumn(OUTCOME_FIELD);
  const id = esql.col(STATS_COLUMN.id);
  const collection = esql.col(STATS_COLUMN.collection);
  const reason = esql.col(STATS_COLUMN.reason);
  const statusCode = esql.col(STATS_COLUMN.statusCode);
  const outcome = esql.col(STATS_COLUMN.outcome);
  const failedRate = esql.col(STATS_COLUMN.failedRate);
  const { end } = params.window;

  return filterDestinations(esql.from(UNIT_METRICS_STREAM), params)
    .pipe`EVAL delta = TO_DOUBLE(${items})`
    .pipe`INLINE STATS covered_from = MIN(start_timestamp) BY ${destinationId}`
    .pipe`WHERE ${countsFailureOnce()}`
    .pipe`STATS failed_items = SUM(delta), covered_from = MIN(covered_from)
      BY ${id} = ${destinationId}, ${collection} = ${collectionName}, ${reason} = ${errorType}, ${statusCode} = ${httpStatusCode}, ${outcome} = ${outcomeField}`
    .pipe`EVAL window_seconds = DATE_DIFF("milliseconds", covered_from, ${end}) / 1000.0`
    .pipe`EVAL ${failedRate} = failed_items / window_seconds`
    .pipe`KEEP ${id}, ${collection}, ${reason}, ${statusCode}, ${outcome}, ${failedRate}`
    .pipe`SORT ${failedRate} DESC`.pipe`LIMIT ${ESQL_MAX_ROWS}`;
};
