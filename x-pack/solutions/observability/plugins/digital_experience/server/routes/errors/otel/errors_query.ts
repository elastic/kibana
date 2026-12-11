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
  jsErrorFingerprint,
  jsErrorMessageFrames,
  jsErrorStackBody,
  jsErrorStackFrames,
} from '../../../../common/js_error_fingerprint';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
} from '../../../../common/overview_filters_esql';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { EVENT_EXCEPTION, OTEL_LOGS_INDEX } from '../../../../common/otel_data';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';
import { applicationDocuments, inEnvironmentFilter } from '../../../lib/otel/queries';
import type { ApplicationSearchParams } from '../../application_tab_route';

/** The columns of a row of `jsErrorGroupsQuery`. */
const COLUMNS = {
  stackBody: 'stack_body',
  stackFrames: 'stack_frames',
  fingerprint: 'fingerprint',
  events: 'events',
  lastSeen: 'last_seen',
  type: 'type',
  message: 'message',
  stacktrace: 'stacktrace',
  noFramesMessage: 'no_frames_message',
} as const;

/** The row of `jsErrorGroupsQuery`: one group of JS errors, by its fingerprint. */
export interface JsErrorGroupRow {
  [COLUMNS.fingerprint]: string;
  [COLUMNS.events]: number;
  [COLUMNS.lastSeen]: string;
  /** Of the group's latest error; a column every error has null for is left out of the response. */
  [COLUMNS.type]?: string | null;
  [COLUMNS.message]?: string | null;
  [COLUMNS.stacktrace]?: string | null;
}

/**
 * The `filter` of `jsErrorGroupsQuery`: the application's browser documents in the time range and
 * the selected environment, and those the KQL query matches.
 */
export const errorsGroupsFilter = ({
  environment,
  ...application
}: Pick<ApplicationSearchParams, 'serviceName' | 'start' | 'end' | 'environment' | 'kuery'>) => ({
  bool: { filter: [...applicationDocuments(application), inEnvironmentFilter(environment)] },
});

/**
 * The exception events of the application's browser documents, which the request's `filter` keeps,
 * narrowed by the Overview's filters as the Errors tab always has: the page too, which errors carry
 * as the route they were thrown on, but not the URL text.
 */
const errorDocuments = (filters: OverviewFilters): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const conditions = [
    `${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_EXCEPTION)}`,
    ...esqlDocumentConditions(filters),
    ...esqlLogConditions(filters),
  ];
  return [
    `FROM ${OTEL_LOGS_INDEX}`,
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
 * Every error loses the lines of its stack trace before the first frame (its `Name: message`) and is
 * counted by the rest, so that the rules of the fingerprint read each distinct stack trace once, not
 * every error: the errors of one bug share their frames per build and browser, and the range holds
 * far fewer of those than it has errors. An error without frames is counted by its message too (as
 * the fingerprint reads it, numbers aside), the one thing it has to group on.
 */
export const jsErrorGroupsQuery = (filters: OverviewFilters): ComposerQuery => {
  const {
    stackBody,
    stackFrames,
    fingerprint,
    events,
    lastSeen,
    type,
    message,
    stacktrace,
    noFramesMessage,
  } = COLUMNS;
  const { type: typeField, message: messageField, stacktrace: stacktraceField } = JS_ERROR_FIELDS;
  const typeColumn = esql.col(typeField);
  const messageColumn = esql.col(messageField);
  const stacktraceColumn = esql.col(stacktraceField);
  const body = esql.col(stackBody);
  return (
    // The OTel attributes an index doesn't map read as null instead of failing the query.
    esql(errorDocuments(filters).join('\n')).addSetCommand('unmapped_fields', 'nullify')
      .pipe`EVAL ${body} = ${jsErrorStackBody()}`.pipe`STATS ${esql.col(events)} = COUNT(*),
        ${esql.col(lastSeen)} = MAX(@timestamp),
        ${messageColumn} = LAST(${messageColumn}, @timestamp),
        ${stacktraceColumn} = LAST(${stacktraceColumn}, @timestamp)
        BY ${typeColumn}, ${body},
        ${esql.col(noFramesMessage)} = CASE(${body} IS NULL OR ${body} == "", ${jsErrorMessageFrames()}, NULL)`
      .pipe`EVAL ${esql.col(stackFrames)} = ${jsErrorStackFrames(body)}`
      .pipe`EVAL ${esql.col(fingerprint)} = ${jsErrorFingerprint(esql.col(stackFrames), esql.col(noFramesMessage))}`
      .pipe`STATS ${esql.col(events)} = SUM(${esql.col(events)}),
        ${esql.col(lastSeen)} = MAX(${esql.col(lastSeen)}),
        ${esql.col(type)} = LAST(${typeColumn}, ${esql.col(lastSeen)}),
        ${esql.col(message)} = LAST(${messageColumn}, ${esql.col(lastSeen)}),
        ${esql.col(stacktrace)} = LAST(${stacktraceColumn}, ${esql.col(lastSeen)})
        BY ${esql.col(fingerprint)}`
      .pipe`SORT ${esql.col(events)} DESC, ${esql.col(lastSeen)} DESC, ${esql.col(fingerprint)}`
      .pipe`LIMIT ${ERROR_GROUPS_LIMIT}`
  );
};
