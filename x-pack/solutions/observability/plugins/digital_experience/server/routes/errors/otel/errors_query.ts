/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import {
  JS_ERROR_FIELDS,
  JS_ERROR_STACK_COLUMNS,
  jsErrorFingerprint,
  jsErrorGroupingInputs,
  jsErrorOutlineFrames,
  jsErrorStackOutline,
} from '../../../../common/js_error_fingerprint';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
} from '../../../../common/overview_filters_esql';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { EVENT_EXCEPTION } from '../../../../common/otel_data';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';
import { JS_ERROR_HISTOGRAM_BUCKETS } from '../../../../common/types/errors';
import { applicationDocuments, inEnvironmentFilter } from '../../../lib/otel/queries';
import { tabDocumentFilters } from '../../../lib/otel/tab_filters';
import type { ApplicationSearchParams } from '../../application_tab_route';

/** The columns of a row of `jsErrorGroupsQuery`. */
const COLUMNS = {
  fingerprint: 'fingerprint',
  events: 'events',
  lastSeen: 'last_seen',
  type: 'type',
  message: 'message',
  stacktrace: 'stacktrace',
  bucket: 'bucket',
} as const;

/** The column of a group's errors in bucket `index` of the range. */
export const histogramColumn = (index: number): `bucket_${number}` => `bucket_${index}`;

/** The row of `jsErrorGroupsQuery`: one group of JS errors, by its fingerprint. */
export interface JsErrorGroupRow {
  [COLUMNS.fingerprint]: string;
  [COLUMNS.events]: number;
  [COLUMNS.lastSeen]: string;
  /** Of the group's latest error; a column every error has null for is left out of the response. */
  [COLUMNS.type]?: string | null;
  [COLUMNS.message]?: string | null;
  [COLUMNS.stacktrace]?: string | null;
  /** The errors per bucket of the range: `bucket_0` to `bucket_23`, see `histogramColumn`. */
  [bucketColumn: `bucket_${number}`]: number | null | undefined;
}

/**
 * Error type is an indexed field. The shared filters need the coalesced columns in ES|QL.
 */
export const errorsGroupsFilter = ({
  environment,
  facets,
  ...application
}: Pick<
  ApplicationSearchParams,
  'serviceName' | 'start' | 'end' | 'environment' | 'kuery' | 'facets'
>) => ({
  bool: {
    filter: [
      ...applicationDocuments(application),
      inEnvironmentFilter(environment),
      ...tabDocumentFilters({ facets }),
    ],
  },
});

/**
 * The exception events of the application's browser documents, which the request's `filter` keeps,
 * narrowed by the Overview's filters as the Errors tab always has: the page too, which errors carry
 * as the route they were thrown on, but not the URL text.
 */
const errorDocuments = (filters: OverviewFilters, logsIndex: string): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const conditions = [
    `${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_EXCEPTION)}`,
    ...esqlDocumentConditions(filters),
    ...esqlLogConditions(filters),
  ];
  return [
    `FROM ${logsIndex}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    `| WHERE ${conditions.join(' AND ')}`,
  ];
};

/**
 * One more group than the tab lists, so that `ERROR_GROUPS_ROWS + 1` rows tell that less frequent
 * ones were left out.
 */
export const ERROR_GROUPS_LIMIT = ERROR_GROUPS_ROWS + 1;

/**
 * The JS errors by fingerprint (the type and the frames of the stack trace, as `jsErrorFingerprint`
 * reads them), most frequent first, each with its latest error's type, message and stack trace as
 * its example. The message is never a group of its own: it often holds ids or values that would
 * split one error into many.
 *
 * Errors with a current ingest fingerprint are counted by it. Each other error loses the lines
 * of its stack trace before the first frame (its `Name: message`) and is
 * counted by the rest, so that the rules of the fingerprint read each distinct stack trace once, not
 * every error: the errors of one bug share their frames per build and browser, and the range holds
 * far fewer of those than it has errors. Each distinct stack is then read to its outline (without
 * positions, bundle hashes and async callers, `jsErrorStackOutline`) and counted by it, so that the
 * rest of the rules read each outline once: one per bug and browser, about, whatever the builds. An
 * error without frames is counted by its message too (as the fingerprint reads it, without the ids,
 * URLs and numbers in it), the one thing it has to group on.
 *
 * Each group also gets its errors per bucket (`JS_ERROR_HISTOGRAM_BUCKETS` equal ones of
 * `[start, end)`) for a histogram, as a filtered count per bucket: a bucket in the key of the first
 * count would multiply its groups by the number of buckets.
 */
export const jsErrorGroupsQuery = (
  filters: OverviewFilters,
  { indices, start, end }: Pick<ApplicationSearchParams, 'indices' | 'start' | 'end'>
): ComposerQuery => {
  const { fingerprint, bucket } = COLUMNS;
  const { storedFingerprint, stackBody, stackOutline, stackFrames, noFramesMessage } =
    JS_ERROR_STACK_COLUMNS;
  const inputs = jsErrorGroupingInputs();
  const stored = esql.col(storedFingerprint);
  const body = esql.col(stackBody);
  const outline = esql.col(stackOutline);
  const fallback = jsErrorFingerprint(esql.col(stackFrames), esql.col(noFramesMessage));
  const histogramIndexes = Array.from({ length: JS_ERROR_HISTOGRAM_BUCKETS }, (_, index) => index);
  const bucketCounts = histogramIndexes.map(
    (index) => `${histogramColumn(index)} = COUNT(*) WHERE ${bucket} == ${index}`
  );
  const bucketSums = histogramIndexes.map(
    (index) => `${histogramColumn(index)} = SUM(${histogramColumn(index)})`
  );
  // The columns are quoted: the attributes' names have dots.
  const [type, message, stacktrace] = [
    JS_ERROR_FIELDS.type,
    JS_ERROR_FIELDS.message,
    JS_ERROR_FIELDS.stacktrace,
  ].map((field) => `\`${field}\``);
  return (
    // The OTel attributes an index doesn't map read as null instead of failing the query.
    esql(errorDocuments(filters, indices.logs).join('\n')).addSetCommand(
      'unmapped_fields',
      'nullify'
    ).pipe`EVAL ${stored} = ${inputs.storedFingerprint}`.pipe`EVAL ${body} = ${inputs.stackBody}`
      .pipe`EVAL ${esql.col(noFramesMessage)} = ${inputs.noFramesMessage},
        ${esql.col(bucket)} = ${histogramBucket(start, end)}`.pipe(
      `STATS events = COUNT(*), last_seen = MAX(@timestamp),
          ${message} = LAST(${message}, @timestamp), ${stacktrace} = LAST(${stacktrace}, @timestamp),
          ${bucketCounts.join(', ')}
          BY ${type}, ${storedFingerprint}, ${stackBody}, ${noFramesMessage}`
    ).pipe`EVAL ${outline} = ${jsErrorStackOutline(body)}`.pipe(
      `STATS events = SUM(events), last_seen = MAX(last_seen),
          ${message} = LAST(${message}, last_seen), ${stacktrace} = LAST(${stacktrace}, last_seen),
          ${bucketSums.join(', ')}
          BY ${type}, ${storedFingerprint}, ${stackOutline}, ${noFramesMessage}`
    ).pipe`EVAL ${esql.col(stackFrames)} = ${jsErrorOutlineFrames(outline)}`
      .pipe`EVAL ${esql.col(fingerprint)} = COALESCE(${stored}, ${fallback})`.pipe(
      `STATS events = SUM(events), last_seen = MAX(last_seen),
          type = LAST(${type}, last_seen), message = LAST(${message}, last_seen),
          stacktrace = LAST(${stacktrace}, last_seen), ${bucketSums.join(', ')}
          BY ${fingerprint}`
    ).pipe`SORT events DESC, last_seen DESC, fingerprint`.pipe`LIMIT ${ERROR_GROUPS_LIMIT}`
  );
};

/**
 * The bucket (0 to `JS_ERROR_HISTOGRAM_BUCKETS - 1`) an error falls in, as an ES|QL expression: the
 * range is split into equal parts by integer arithmetic on the epoch milliseconds, so that every
 * query and the response read the same bucket boundaries. An error at `end` itself is in the last.
 */
const histogramBucket = (start: number, end: number) =>
  esql.exp`TO_INTEGER(LEAST(${JS_ERROR_HISTOGRAM_BUCKETS - 1}::long, GREATEST(0::long, (TO_LONG(TO_DATETIME(@timestamp)) - ${start}) * ${JS_ERROR_HISTOGRAM_BUCKETS} / ${Math.max(end - start, 1)})))`;
