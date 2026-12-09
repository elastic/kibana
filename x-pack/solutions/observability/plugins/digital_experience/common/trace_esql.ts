/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRACE_ID } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { OTEL_TRACES_INDEX } from './otel_data';

/**
 * The spans of one trace in the order they started, to read in Discover: where APM has no trace to
 * open because no service reported a transaction, as with the spans of an OpenTelemetry SDK. It
 * reads the indices the backend spans were counted in, and the OTel trace indices for the browser's
 * own spans. `trace.id` is the field of APM Server's spans and an alias in the OTel indices.
 */
export const traceSpansQuery = (traceId: string, backendIndices?: string | null): string => {
  const indices = [
    ...new Set(
      [...(backendIndices?.split(',') ?? []), OTEL_TRACES_INDEX]
        .map((index) => index.trim())
        .filter(Boolean)
    ),
  ];
  return [
    `FROM ${indices.join(',')}`,
    `| WHERE ${TRACE_ID} == ${escapeStringValue(traceId)}`,
    '| SORT @timestamp ASC',
  ].join('\n');
};
