/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExemplarRecord, getSpanReference } from './exemplar_utils';
import type { Exemplar } from '../types';

const getExemplar = (fields: Exemplar['fields']): Exemplar => ({
  timestamp: '2026-11-06T11:24:40.964Z',
  value: 0.015,
  fields,
});

describe('getSpanReference', () => {
  it('returns the trace ID and span ID', () => {
    expect(getSpanReference(getExemplar({ trace_id: 'abc', span_id: 'def' }))).toEqual({
      traceId: 'abc',
      spanId: 'def',
    });
  });

  it.each([
    ['the span ID', { trace_id: 'abc', span_id: null }],
    ['the trace ID', { trace_id: null, span_id: 'def' }],
    ['both IDs', {}],
  ])('returns undefined without %s', (_, fields) => {
    expect(getSpanReference(getExemplar(fields))).toBeUndefined();
  });
});

describe('getExemplarRecord', () => {
  it('builds the record from the exemplar document', () => {
    const source = {
      '@timestamp': '2026-11-06T11:24:40.964Z',
      metric_name: 'http.server.request.duration',
      attributes: { 'http.route': '/orders' },
    };

    expect(
      getExemplarRecord(
        getExemplar({ metric_name: 'http.server.request.duration', exemplar_source: source })
      )
    ).toEqual({
      id: 'exemplar',
      raw: source,
      flattened: {
        '@timestamp': '2026-11-06T11:24:40.964Z',
        metric_name: 'http.server.request.duration',
        'attributes.http.route': '/orders',
      },
    });
  });

  it('falls back to the exemplar row without a document', () => {
    const row = { metric_name: 'http.server.request.duration', value: 0.015 };

    expect(getExemplarRecord(getExemplar(row))).toEqual({
      id: 'exemplar',
      raw: row,
      flattened: row,
    });
  });
});
