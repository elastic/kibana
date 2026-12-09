/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { traceSpansQuery } from './trace_esql';

describe('traceSpansQuery', () => {
  it('lists the spans of the trace in the OTel trace indices, in the order they started', () => {
    expect(traceSpansQuery('a'.repeat(32))).toBe(
      `FROM traces-*.otel-*\n| WHERE trace_id == "${'a'.repeat(32)}"\n| SORT @timestamp ASC`
    );
  });

  it('escapes the trace id', () => {
    expect(traceSpansQuery('a"b')).toContain('trace_id == "a\\"b"');
  });

  it('is valid ES|QL', () => {
    expect(Parser.parse(traceSpansQuery('a'.repeat(32))).errors).toEqual([]);
  });
});
