/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensXYOverlayDatum } from '@kbn/lens-common';
import moment from 'moment';
import { getExemplarTooltipRows } from './exemplar_tooltip';

const TIMESTAMP = '2026-11-06T11:58:26.123Z';

const DATE_FORMAT = 'MMM D, YYYY @ HH:mm:ss.SSS';

const getRows = (datum: LensXYOverlayDatum) =>
  getExemplarTooltipRows({ datum, formattedValue: '22 ms' }, DATE_FORMAT).map(
    ({ label, value }) => `${label}: ${value}`
  );

const EXEMPLAR = { metric_name: 'http.server.request.duration', '@timestamp': TIMESTAMP };

const withResource = (attributes: Record<string, unknown>) => ({
  ...EXEMPLAR,
  exemplar_source: { resource: { attributes } },
});

const manyAttributes = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`field.${i}`, `value-${i}`]));

describe('getExemplarTooltipRows', () => {
  it('shows the metric value, the time, then the trace and span ids', () => {
    const rows = getRows({ ...EXEMPLAR, trace_id: 'abc123', span_id: 'def456' });

    expect(rows).toEqual([
      'http.server.request.duration: 22 ms',
      `timestamp: ${moment(TIMESTAMP).format(DATE_FORMAT)}`,
      'traceId: abc123',
      'spanId: def456',
    ]);
  });

  it('shows the resource attributes after the span, flattened to dotted keys', () => {
    const rows = getRows(withResource({ service: { name: 'checkout' }, 'host.name': 'node-1' }));

    expect(rows.slice(2)).toEqual(['service.name: checkout', 'host.name: node-1']);
  });

  it('shows ten resource attributes, then how many are hidden and how to see them', () => {
    const rows = getRows(withResource(manyAttributes(13)));

    expect(rows.slice(2, 12)).toEqual(
      Array.from({ length: 10 }, (_, i) => `field.${i}: value-${i}`)
    );
    expect(rows.at(-1)).toBe('+3 more: click to see all');
  });

  it('joins multi-value attributes and skips empty ones', () => {
    const rows = getRows(
      withResource({
        'service.tags': ['a', 'b'],
        'host.name': null,
        'host.ip': [],
        'os.type': [''],
      })
    );

    expect(rows.slice(2)).toEqual(['service.tags: a, b']);
  });
});
