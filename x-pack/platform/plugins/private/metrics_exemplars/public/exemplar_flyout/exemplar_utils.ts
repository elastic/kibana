/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { flattenObject } from '@kbn/object-utils';
import { SOURCE_COLUMN, SPAN_ID_COLUMN, TRACE_ID_COLUMN } from '../constants';
import type { Exemplar, SpanReference } from '../types';

/** The exemplar's span, when the exemplar has both a trace ID and a span ID. */
export const getSpanReference = ({ fields }: Exemplar): SpanReference | undefined => {
  const traceId = fields[TRACE_ID_COLUMN];
  const spanId = fields[SPAN_ID_COLUMN];
  return typeof traceId === 'string' && typeof spanId === 'string'
    ? { traceId, spanId }
    : undefined;
};

/** The exemplar document as stored in Elasticsearch, so every tab shows the same fields. */
export const getExemplarRecord = ({ fields }: Exemplar): DataTableRecord => {
  const doc = (fields[SOURCE_COLUMN] ?? fields) as Record<string, unknown>;
  return { id: 'exemplar', raw: doc, flattened: flattenObject(doc) };
};
