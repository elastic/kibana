/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { traceSpansQuery } from './trace_esql';

const TRACE_ID = 'a'.repeat(32);

describe('traceSpansQuery', () => {
  it('lists the spans of the trace in the indices they were counted in, and the OTel trace indices, in the order they started', () => {
    expect(traceSpansQuery(TRACE_ID, 'custom-spans-*,traces-apm*')).toBe(
      `FROM custom-spans-*,traces-apm*,traces-*.otel-*\n| WHERE trace.id == "${TRACE_ID}"\n| SORT @timestamp ASC`
    );
  });

  it('names an index once, as the OTel trace indices are among the ones APM is set to read', () => {
    expect(traceSpansQuery(TRACE_ID, 'traces-apm*, apm-*,traces-*.otel-*')).toContain(
      'FROM traces-apm*,apm-*,traces-*.otel-*\n'
    );
  });

  it('reads the OTel trace indices without the indices of the backend', () => {
    expect(traceSpansQuery(TRACE_ID)).toContain('FROM traces-*.otel-*\n');
    expect(traceSpansQuery(TRACE_ID, null)).toContain('FROM traces-*.otel-*\n');
  });

  it("reads a remote cluster's OTel trace indices with its backend indices, never this cluster's", () => {
    expect(traceSpansQuery(TRACE_ID, 'eu-west:traces-apm*,eu-west:apm-*')).toContain(
      'FROM eu-west:traces-apm*,eu-west:apm-*,eu-west:traces-*.otel-*\n'
    );
  });

  it('reads the OTel trace indices of the cluster the request was read from, without backend indices', () => {
    expect(traceSpansQuery(TRACE_ID, null, 'eu-west')).toContain('FROM eu-west:traces-*.otel-*\n');
  });

  it('escapes the trace id', () => {
    expect(traceSpansQuery('a"b')).toContain('trace.id == "a\\"b"');
  });

  it('is valid ES|QL', () => {
    expect(Parser.parse(traceSpansQuery(TRACE_ID, 'traces-apm*,custom-*')).errors).toEqual([]);
  });
});
