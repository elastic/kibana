/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensXYOverlayDatum } from '@kbn/lens-common';
import { SPAN_ID_COLUMN, TIMESTAMP_COLUMN, TRACE_ID_COLUMN, VALUE_COLUMN } from './constants';
import type { Exemplar, SpanReference } from './types';

/** ES|QL returns dates as ISO strings, while time charts expect milliseconds. */
export const getTimestamp = (row: LensXYOverlayDatum): number => Date.parse(row[TIMESTAMP_COLUMN]);

export const getValue = (row: LensXYOverlayDatum): number => Number(row[VALUE_COLUMN]);

export const isDrawable = (row: LensXYOverlayDatum): boolean =>
  !Number.isNaN(getTimestamp(row)) && !Number.isNaN(getValue(row));

/** The exemplar's span, when the exemplar has both a trace ID and a span ID. */
export const getSpanReference = ({ fields }: Exemplar): SpanReference | undefined => {
  const traceId = fields[TRACE_ID_COLUMN];
  const spanId = fields[SPAN_ID_COLUMN];
  return typeof traceId === 'string' && typeof spanId === 'string'
    ? { traceId, spanId }
    : undefined;
};
