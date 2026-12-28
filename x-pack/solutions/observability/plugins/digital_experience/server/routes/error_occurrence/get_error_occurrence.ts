/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { isRequestAbortedError } from '@kbn/es-errors';
import { z } from '@kbn/zod/v4';
import { cleanedValue } from '../../../common/esql_values';
import { clusterOfIndex, indicesOfSession } from '../../../common/indices';
import { JS_ERROR_FIELDS } from '../../../common/js_error_fingerprint';
import {
  BROWSER_TAB_ID,
  ENVIRONMENT_FIELDS,
  OTEL_TRACE_ID,
  attributeField,
} from '../../../common/otel_data';
import { FILTER_SOURCE_FIELDS } from '../../../common/overview_filter_fields';
import type { JsErrorOccurrence, JsErrorOccurrenceResponse } from '../../../common/types/errors';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import { errorsGroupsFilter, fingerprintedErrorDocuments } from '../errors/otel/errors_query';
import { getBreadcrumbs } from './get_breadcrumbs';
import { getErrorReplayContext } from './replay_context';

interface Navigation {
  direction: 'first' | 'latest' | 'previous' | 'next';
  cursor?: string;
}

interface OccurrenceRow {
  _index: string;
  timestamp: string;
  tie: string;
  type?: string;
  message?: string;
  stacktrace?: string;
  browser_name?: string;
  app_version?: string;
  session_id?: string;
  tab_id?: string;
  trace_id?: string;
  environment?: string;
}

const decodeCursor = (cursor: string) => Buffer.from(cursor, 'base64url').toString().split('|');

export const isValidCursor = (cursor: string): boolean => {
  const [timestamp, tie, extra] = decodeCursor(cursor);
  return (
    /^[\w-]+$/.test(cursor) &&
    extra === undefined &&
    /^[a-f0-9]{64}$/.test(tie) &&
    z.iso.datetime().safeParse(timestamp).success
  );
};

const coalesce = (fields: readonly string[]) => `COALESCE(${fields.map(cleanedValue).join(', ')})`;

export const getErrorOccurrence = async (
  { esClient, ...search }: ApplicationSearch,
  fingerprint: string,
  { direction, cursor }: Navigation
): Promise<JsErrorOccurrenceResponse> => {
  const ascending = direction === 'first' || direction === 'next';
  const { indices, filters = {} } = search;
  // A document ID is unique only within its index. Keep both out of the public cursor.
  let query = fingerprintedErrorDocuments(filters, `${indices.logs} METADATA _index, _id`)
    .pipe`WHERE fingerprint == ${{ fingerprint }}`
    .pipe`EVAL tie = SHA256(CONCAT(_index, ":", _id))`;
  if (cursor && (direction === 'previous' || direction === 'next')) {
    const [timestamp, tie] = decodeCursor(cursor);
    query = query.pipe`EVAL cursor_time = TO_DATE_NANOS(${{ timestamp }})`;
    query = ascending
      ? query.pipe`WHERE @timestamp > cursor_time OR (@timestamp == cursor_time AND tie > ${{ tie }})`
      : query.pipe`WHERE @timestamp < cursor_time OR (@timestamp == cursor_time AND tie < ${{ tie }})`;
  }

  const order = ascending ? 'ASC' : 'DESC';
  const [row, more] = await runEsql<OccurrenceRow>(
    esClient,
    'get_digital_experience_otel_error_occurrence',
    query.pipe(`SORT @timestamp ${order}, tie ${order}`).pipe`LIMIT 2`
      .pipe(`EVAL browser_name = ${coalesce(FILTER_SOURCE_FIELDS.browser)},
                  app_version = ${coalesce(FILTER_SOURCE_FIELDS.appVersion)},
                  environment = ${coalesce(ENVIRONMENT_FIELDS)},
                  tab_id = ${cleanedValue(attributeField(BROWSER_TAB_ID))}`)
      .pipe`EVAL timestamp = @timestamp, type = ${esql.col(JS_ERROR_FIELDS.type)},
        message = ${esql.col(JS_ERROR_FIELDS.message)}, stacktrace = ${esql.col(JS_ERROR_FIELDS.stacktrace)}`
      .pipe`KEEP _index, timestamp, tie, type, message, stacktrace, browser_name, app_version,
        session_id, tab_id, ${esql.col(OTEL_TRACE_ID)}, environment`,
    errorsGroupsFilter(search)
  );
  if (!row) {
    return { occurrence: null, breadcrumbs: [] };
  }

  const cluster = clusterOfIndex(row._index);
  const occurrence: JsErrorOccurrence = {
    cursor: Buffer.from(`${row.timestamp}|${row.tie}`).toString('base64url'),
    timestamp: row.timestamp,
    type: row.type ?? null,
    message: row.message ?? null,
    stacktrace: row.stacktrace ?? null,
    browser: row.browser_name ?? null,
    version: row.app_version ?? null,
    sessionId: row.session_id ?? null,
    tabId: row.tab_id ?? null,
    traceId: row.trace_id ?? null,
    ...(cluster && { cluster }),
    hasPrevious: ascending ? direction === 'next' : !!more,
    hasNext: ascending ? !!more : direction === 'previous',
  };
  if (!occurrence.sessionId) {
    return { occurrence, breadcrumbs: [] };
  }

  const sources = indicesOfSession(indices, cluster);
  const [breadcrumbs, replay] = await Promise.all([
    getBreadcrumbs({
      esClient,
      indices: sources,
      serviceName: search.serviceName,
      environment: row.environment,
      start: search.start,
      timestamp: occurrence.timestamp,
      sessionId: occurrence.sessionId,
    }).catch((error) => {
      if (isRequestAbortedError(error)) {
        throw error;
      }
      return undefined;
    }),
    getErrorReplayContext({ ...search, indices: sources, esClient }, occurrence),
  ]);
  return {
    occurrence,
    breadcrumbs: breadcrumbs ?? [],
    ...(breadcrumbs === undefined && { contextUnavailable: true }),
    ...(replay && { replay }),
  };
};
