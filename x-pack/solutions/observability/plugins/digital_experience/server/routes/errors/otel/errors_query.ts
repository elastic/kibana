/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { APP_VERSION_ESQL, cleanedValue } from '../../../../common/esql_values';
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
import {
  EVENT_EXCEPTION,
  EVENT_NAVIGATION,
  EVENT_NAVIGATION_TIMING,
} from '../../../../common/otel_data';
import { SOURCE_SESSION_ID_FIELD } from '../../../../common/otel_source_fields';
import {
  SESSION_RATE_COLUMN,
  SESSION_WEIGHT_COLUMN,
  sessionRateEval,
  sessionWeightEval,
} from '../../../../common/session_sampling';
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

export interface HistogramRow {
  [bucketColumn: `bucket_${number}`]: number | null | undefined;
}

/** The row of `jsErrorGroupsQuery`: one group of JS errors, by its fingerprint. */
export interface JsErrorGroupRow extends HistogramRow {
  [COLUMNS.fingerprint]: string;
  [COLUMNS.events]: number;
  [COLUMNS.lastSeen]: string;
  /** Of the group's latest error; a column every error has null for is left out of the response. */
  [COLUMNS.type]?: string | null;
  [COLUMNS.message]?: string | null;
  [COLUMNS.stacktrace]?: string | null;
  sessions?: number;
  previous_count?: number;
  first_seen?: string;
}

export interface JsErrorSummaryRow extends HistogramRow {
  fingerprint?: null;
  is_current: boolean;
  groups?: number | null;
  total?: number | null;
  sessions?: number | null;
  total_sessions?: number | null;
  app_version?: string | null;
  first_seen?: string | null;
  nav_views?: number | null;
  load_views?: number | null;
}

/** Navigation events have no exception type but supply the impact denominators. */
const errorTypeFilters = (facets: ApplicationSearchParams['facets'], includeImpact: boolean) => {
  const filter = tabDocumentFilters({ facets });
  if (!includeImpact || !filter.length) return filter;
  return [
    {
      bool: {
        should: [
          { terms: { [OTEL_EVENT_NAME]: [EVENT_NAVIGATION, EVENT_NAVIGATION_TIMING] } },
          { bool: { filter } },
        ],
        minimum_should_match: 1,
      },
    },
  ];
};

/** Error type is indexed; the shared filters need the coalesced columns in ES|QL. */
export const errorsGroupsFilter = ({
  environment,
  facets,
  includeImpact = false,
  ...application
}: Pick<
  ApplicationSearchParams,
  'serviceName' | 'start' | 'end' | 'environment' | 'kuery' | 'facets'
> & { includeImpact?: boolean }) => ({
  bool: {
    filter: [
      ...applicationDocuments(application),
      inEnvironmentFilter(environment),
      ...errorTypeFilters(facets, includeImpact),
    ],
  },
});

export const isException = `${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_EXCEPTION)}`;

export const errorDocuments = (
  filters: OverviewFilters,
  logsIndex: string,
  eventCondition: string
): ComposerQuery => {
  const filterEvals = esqlFilterEvals(filters);
  const conditions = [
    eventCondition,
    ...esqlDocumentConditions(filters),
    ...esqlLogConditions(filters),
  ];
  const commands = [
    `FROM ${logsIndex}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    `| WHERE ${conditions.join(' AND ')}`,
  ];
  return esql(commands.join('\n')).addSetCommand('unmapped_fields', 'nullify');
};

/**
 * One more group than the tab lists, so that `ERROR_GROUPS_ROWS + 1` rows tell that less frequent
 * ones were left out.
 */
export const ERROR_GROUPS_LIMIT = ERROR_GROUPS_ROWS + 1;

// One earlier observation establishes a baseline for up to five timeline markers.
const VERSION_ROWS = 5 + 1;

const histogramIndexes = Array.from({ length: JS_ERROR_HISTOGRAM_BUCKETS }, (_, index) => index);
const bucketCounts = histogramIndexes.map(
  (index) =>
    `${histogramColumn(index)} = SUM(${SESSION_WEIGHT_COLUMN}) WHERE ${COLUMNS.bucket} == ${index}`
);
const bucketSums = histogramIndexes.map(
  (index) => `${histogramColumn(index)} = SUM(${histogramColumn(index)})`
);
const [type, message, stacktrace] = [
  JS_ERROR_FIELDS.type,
  JS_ERROR_FIELDS.message,
  JS_ERROR_FIELDS.stacktrace,
].map((field) => `\`${field}\``);

export const errorInputs = (query: ComposerQuery) => {
  const { storedFingerprint, stackBody, noFramesMessage } = JS_ERROR_STACK_COLUMNS;
  const inputs = jsErrorGroupingInputs();
  return query.pipe`EVAL ${esql.col(storedFingerprint)} = ${inputs.storedFingerprint}`
    .pipe`EVAL ${esql.col(stackBody)} = ${inputs.stackBody}`
    .pipe`EVAL ${esql.col(noFramesMessage)} = ${inputs.noFramesMessage}`;
};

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
  const stored = esql.col(storedFingerprint);
  const body = esql.col(stackBody);
  const outline = esql.col(stackOutline);
  const fallback = jsErrorFingerprint(esql.col(stackFrames), esql.col(noFramesMessage));
  const query = errorInputs(errorDocuments(filters, indices.logs, isException));
  return query.pipe(`EVAL ${sessionWeightEval()}`)
    .pipe`EVAL ${esql.col(bucket)} = ${histogramBucket(start, end)}`.pipe(
    `STATS events = SUM(${SESSION_WEIGHT_COLUMN}), last_seen = MAX(@timestamp),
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
  ).pipe`SORT events DESC, last_seen DESC, fingerprint`.pipe`LIMIT ${ERROR_GROUPS_LIMIT}`;
};

/** The errors' `fingerprint` column, from the grouping inputs `errorInputs` adds. */
export const withFingerprint = (query: ComposerQuery): ComposerQuery => {
  const { storedFingerprint, stackBody, stackOutline, stackFrames, noFramesMessage } =
    JS_ERROR_STACK_COLUMNS;
  const fallback = jsErrorFingerprint(esql.col(stackFrames), esql.col(noFramesMessage));
  return query.pipe`EVAL ${esql.col(stackOutline)} = ${jsErrorStackOutline(esql.col(stackBody))}`
    .pipe`EVAL ${esql.col(stackFrames)} = ${jsErrorOutlineFrames(esql.col(stackOutline))}`
    .pipe`EVAL fingerprint = COALESCE(${esql.col(storedFingerprint)}, ${fallback})`;
};

const sessionId = `EVAL session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`;

/** Keep individual events for session and browser breakdowns. */
export const fingerprintedErrorDocuments = (
  filters: OverviewFilters,
  logsIndex: string
): ComposerQuery =>
  withFingerprint(errorInputs(errorDocuments(filters, logsIndex, isException))).pipe(sessionId);

const exceptionInputs = () => errorInputs(esql(`WHERE ${isException}`));

/** Count distinct sessions on the events: one session can span stacks, builds and fingerprints. */
export const jsErrorImpactQuery = (
  filters: OverviewFilters,
  { indices, start, end }: Pick<ApplicationSearchParams, 'indices' | 'start' | 'end'>
): ComposerQuery => {
  const navigation = escapeStringValue(EVENT_NAVIGATION);
  const load = escapeStringValue(EVENT_NAVIGATION_TIMING);
  const events = `${OTEL_EVENT_NAME} IN (${escapeStringValue(EVENT_EXCEPTION)}, ${navigation}, ${load})`;
  const sort = 'SORT events DESC, last_seen DESC, fingerprint';

  const groups = `${withFingerprint(exceptionInputs()).toRequest().query}
    | STATS events = SUM(CASE(is_current, ${SESSION_WEIGHT_COLUMN}, 0.0)),
        previous_count = SUM(CASE(NOT is_current, ${SESSION_WEIGHT_COLUMN}, 0.0)),
        sessions = COUNT_DISTINCT(session_id) WHERE is_current,
        first_seen = MIN(@timestamp) WHERE is_current,
        last_seen = MAX(@timestamp) WHERE is_current,
        type = LAST(${type}, @timestamp) WHERE is_current,
        message = LAST(${message}, @timestamp) WHERE is_current,
        stacktrace = LAST(${stacktrace}, @timestamp) WHERE is_current,
        ${bucketCounts.join(', ')} BY fingerprint, ${SESSION_RATE_COLUMN}
    | STATS events = SUM(events), previous_count = SUM(previous_count),
        sessions = SUM(sessions / ${SESSION_RATE_COLUMN}),
        first_seen = MIN(first_seen), last_seen = MAX(last_seen),
        type = LAST(type, last_seen) WHERE last_seen IS NOT NULL,
        message = LAST(message, last_seen) WHERE last_seen IS NOT NULL,
        stacktrace = LAST(stacktrace, last_seen) WHERE last_seen IS NOT NULL,
        ${bucketSums.join(', ')} BY fingerprint
    | WHERE events > 0 | ${sort} | LIMIT ${ERROR_GROUPS_LIMIT}`;
  // Only the group totals can discard session IDs and collapse repeated stacks before normalization.
  const { storedFingerprint, stackBody, noFramesMessage } = JS_ERROR_STACK_COLUMNS;
  const distinctStacks = exceptionInputs().pipe(
    `STATS BY ${type}, ${storedFingerprint}, ${stackBody}, ${noFramesMessage}, is_current`
  );
  const groupCounts = `${withFingerprint(distinctStacks).toRequest().query}
    | STATS BY fingerprint, is_current
    | STATS groups = COUNT(*) BY is_current`;
  const totals = `STATS total = SUM(CASE(${isException}, ${SESSION_WEIGHT_COLUMN}, 0.0)),
    sessions = COUNT_DISTINCT(session_id) WHERE ${isException},
    total_sessions = COUNT_DISTINCT(session_id),
    nav_views = SUM(CASE(${OTEL_EVENT_NAME} == ${navigation}, ${SESSION_WEIGHT_COLUMN}, 0.0)),
    load_views = SUM(CASE(${OTEL_EVENT_NAME} == ${load}, ${SESSION_WEIGHT_COLUMN}, 0.0)),
    ${bucketCounts.join(', ')} BY is_current, ${SESSION_RATE_COLUMN}
    | STATS total = SUM(total),
        sessions = SUM(sessions / ${SESSION_RATE_COLUMN}),
        total_sessions = SUM(total_sessions / ${SESSION_RATE_COLUMN}),
        nav_views = SUM(nav_views),
        load_views = SUM(load_views),
        ${bucketSums.join(', ')} BY is_current`;

  const versions = `EVAL app_version = ${APP_VERSION_ESQL}
    | WHERE app_version IS NOT NULL
    | STATS first_seen = MIN(@timestamp) BY app_version
    | EVAL is_current = TO_DATETIME(first_seen) >= TO_DATETIME(${start})
    | SORT first_seen DESC, app_version | LIMIT ${VERSION_ROWS}`;

  // FORK does not preserve order; keep the version rows and two summary rows per period.
  return errorDocuments(filters, indices.logs, events)
    .pipe(sessionId)
    .pipe(`EVAL ${sessionRateEval()}`)
    .pipe(`EVAL ${SESSION_WEIGHT_COLUMN} = 1.0 / ${SESSION_RATE_COLUMN}`)
    .pipe`EVAL is_current = TO_DATETIME(@timestamp) >= TO_DATETIME(${start})`
    .pipe`EVAL bucket = CASE(is_current AND ${esql.col(OTEL_EVENT_NAME)} == ${EVENT_EXCEPTION}, ${histogramBucket(start, end)}, NULL)`
    .pipe(`FORK (${groups}) (${groupCounts}) (${totals}) (${versions})`)
    .pipe(sort).pipe`LIMIT ${ERROR_GROUPS_LIMIT + 4 + VERSION_ROWS}`;
};

/**
 * The bucket (0 to `JS_ERROR_HISTOGRAM_BUCKETS - 1`) an error falls in, as an ES|QL expression: the
 * range is split into equal parts by integer arithmetic on the epoch milliseconds, so that every
 * query and the response read the same bucket boundaries. An error at `end` itself is in the last.
 */
const histogramBucket = (start: number, end: number) =>
  esql.exp`TO_INTEGER(LEAST(${JS_ERROR_HISTOGRAM_BUCKETS - 1}::long, GREATEST(0::long, (TO_LONG(TO_DATETIME(@timestamp)) - ${start}) * ${JS_ERROR_HISTOGRAM_BUCKETS} / ${Math.max(end - start, 1)})))`;
