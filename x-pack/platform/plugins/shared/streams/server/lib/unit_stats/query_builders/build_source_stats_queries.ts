/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { normalizeColumn } from '../../streams/helpers/esql';
import {
  ESQL_MAX_ROWS,
  OUTCOME_FIELD,
  SOURCE_FAILURE_CLASS_STATUS,
  SOURCE_FAILURE_OUTCOME,
  SOURCE_ID_FIELD,
  SOURCE_ITEMS_FIELD,
  SOURCE_REQUESTS_FIELD,
  SOURCE_STATUS_CODE_FIELD,
  STATS_COLUMN,
  UNIT_METRICS_STREAM,
} from '../constants';
import {
  filterByIds,
  filterByUnitAndWindow,
  nullifyUnmappedColumns,
  type StatsQueryBaseParams,
} from './filters';

/** Sources have no config hash, so a pinned one does not apply to them. */
interface SourceStatsQueryParams extends Omit<StatsQueryBaseParams, 'configHash'> {
  /** A non-empty list of source ids. */
  ids: string[];
}

/** The documents of the sources of one request, in the unit and the window. */
const filterSources = ({ ids, unitId, window }: SourceStatsQueryParams): ComposerQuery =>
  nullifyUnmappedColumns(
    filterByIds(
      filterByUnitAndWindow(esql.from(UNIT_METRICS_STREAM), { unitId, window }),
      SOURCE_ID_FIELD,
      ids
    )
  );

/**
 * The request documents of the sources, with the delta as a number and the status as an integer.
 * The status is converted, so a field mapped as a number in one backing index and as a keyword in
 * another still reads.
 */
const sourceRequestDeltas = (params: SourceStatsQueryParams): ComposerQuery => {
  const requests = normalizeColumn(SOURCE_REQUESTS_FIELD);
  const statusField = normalizeColumn(SOURCE_STATUS_CODE_FIELD);
  const statusCode = esql.col(STATS_COLUMN.statusCode);

  return filterSources(params).pipe`WHERE ${requests} IS NOT NULL`
    .pipe`EVAL delta = TO_DOUBLE(${requests}), ${statusCode} = TO_INTEGER(${statusField})`;
};

/**
 * Accepted rate per source, from a plain `FROM`. It is computed as the destination rate is: the
 * exact sum of items over the time from where the first delta in the window starts to the end of
 * the window. Only documents of the items metric count, because the request, duration and bytes
 * documents carry the source id too. A source whose items were all refused or failed has rows but
 * no `success` sum, so its rate is 0, and a source with no items in the window has no row.
 */
export const buildSourceRateQuery = ({
  ids,
  unitId,
  window,
}: SourceStatsQueryParams): ComposerQuery => {
  const items = normalizeColumn(SOURCE_ITEMS_FIELD);
  const outcome = normalizeColumn(OUTCOME_FIELD);
  const sourceId = normalizeColumn(SOURCE_ID_FIELD);
  const acceptedRate = esql.col(STATS_COLUMN.acceptedRate);
  const id = esql.col(STATS_COLUMN.id);

  return filterSources({ ids, unitId, window }).pipe`WHERE ${items} IS NOT NULL`
    .pipe`EVAL delta = TO_DOUBLE(${items})`
    .pipe`STATS accepted_items = SUM(delta) WHERE ${outcome} == "success",
        covered_from = MIN(start_timestamp)
      BY ${id} = ${sourceId}`
    .pipe`EVAL window_seconds = DATE_DIFF("milliseconds", covered_from, ${window.end}) / 1000.0`
    .pipe`EVAL ${acceptedRate} = COALESCE(accepted_items, 0.0) / window_seconds`
    .pipe`KEEP ${id}, ${acceptedRate}`;
};

/**
 * The requests of each source, by HTTP status and outcome, from a plain `FROM`: one row per source,
 * status and outcome, with the sum of the requests and where the first delta of the row starts.
 * The mapper adds the rows of a source up into its request rate, failed rate, classes and failed
 * statuses. Only documents of the requests metric count. The rows are bounded by the ids times the
 * statuses times the two outcomes, far below `ESQL_MAX_ROWS`.
 */
export const buildSourceRequestsQuery = (params: SourceStatsQueryParams): ComposerQuery => {
  const outcomeField = normalizeColumn(OUTCOME_FIELD);
  const sourceId = normalizeColumn(SOURCE_ID_FIELD);
  const requests = esql.col(STATS_COLUMN.requests);
  const coveredFrom = esql.col(STATS_COLUMN.coveredFrom);
  const id = esql.col(STATS_COLUMN.id);
  const statusCode = esql.col(STATS_COLUMN.statusCode);
  const outcome = esql.col(STATS_COLUMN.outcome);

  return sourceRequestDeltas(params)
    .pipe`STATS ${requests} = SUM(delta), ${coveredFrom} = MIN(start_timestamp)
      BY ${id} = ${sourceId}, ${statusCode}, ${outcome} = ${outcomeField}`
    .pipe`LIMIT ${ESQL_MAX_ROWS}`;
};

/**
 * The requests of each source per time bucket, for a chart: all of them, the failed ones, and the
 * failed ones of each class. `failed` is part of `total`, and each class is part of `failed`, as
 * the rates are. A count is null for a bucket with no such requests, and a bucket with no requests
 * has no row. One row per id and bucket, so `bucketMs` keeps it within `ESQL_MAX_ROWS`, as for
 * destination series.
 */
export const buildSourceRequestSeriesQuery = ({
  bucketMs,
  ...params
}: SourceStatsQueryParams & { bucketMs: number }): ComposerQuery => {
  const outcome = normalizeColumn(OUTCOME_FIELD);
  const sourceId = normalizeColumn(SOURCE_ID_FIELD);
  const statusCode = esql.col(STATS_COLUMN.statusCode);
  const total = esql.col(STATS_COLUMN.totalRequests);
  const failed = esql.col(STATS_COLUMN.failedRequests);
  const authentication = esql.col(STATS_COLUMN.authenticationRequests);
  const authorization = esql.col(STATS_COLUMN.authorizationRequests);
  const throttled = esql.col(STATS_COLUMN.throttledRequests);
  const id = esql.col(STATS_COLUMN.id);
  const bucket = esql.col(STATS_COLUMN.bucket);

  return sourceRequestDeltas(params).pipe`STATS ${total} = SUM(delta),
        ${failed} = SUM(delta) WHERE ${outcome} == ${SOURCE_FAILURE_OUTCOME},
        ${authentication} = SUM(delta) WHERE ${outcome} == ${SOURCE_FAILURE_OUTCOME} AND ${statusCode} == ${SOURCE_FAILURE_CLASS_STATUS.authentication},
        ${authorization} = SUM(delta) WHERE ${outcome} == ${SOURCE_FAILURE_OUTCOME} AND ${statusCode} == ${SOURCE_FAILURE_CLASS_STATUS.authorization},
        ${throttled} = SUM(delta) WHERE ${outcome} == ${SOURCE_FAILURE_OUTCOME} AND ${statusCode} == ${SOURCE_FAILURE_CLASS_STATUS.throttled}
      BY ${id} = ${sourceId}, ${bucket} = BUCKET(@timestamp, ${bucketMs} ms)`.pipe`SORT ${bucket}`
    .pipe`LIMIT ${ESQL_MAX_ROWS}`;
};
