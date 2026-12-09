/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { OTEL_TRACE_ID, OTEL_TRACES_INDEX } from './otel_data';

/**
 * The spans of one trace in the OTel trace indices, in the order they started, to read in Discover:
 * where APM has no trace to open because no service reported a transaction, as with the spans of an
 * OpenTelemetry SDK.
 */
export const traceSpansQuery = (traceId: string): string =>
  [
    `FROM ${OTEL_TRACES_INDEX}`,
    `| WHERE ${OTEL_TRACE_ID} == ${escapeStringValue(traceId)}`,
    '| SORT @timestamp ASC',
  ].join('\n');
