/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inferRuntimeType } from './infer_runtime_type';

describe('inferRuntimeType', () => {
  it.each(['10.0.0.1', '::1', '10.20.0.0/16', '2001:db8::/32'])('reads %s as an ip', (value) => {
    expect(inferRuntimeType({ type: 'match', value })).toBe('ip');
  });

  it.each(['2026-09-30', '2026-09-30T14', '2026-09-30T14:05:09Z', '2026-09-30T16:05:09+02:00'])(
    'reads %s as a date',
    (value) => {
      expect(inferRuntimeType({ type: 'match', value })).toBe('date');
    }
  );

  it.each(['2026', '2026-09', '1700000000000', '42', 'true', 'dc-01', '10.0.0.0/33', 'abc/24'])(
    'reads %s as a keyword',
    (value) => {
      expect(inferRuntimeType({ type: 'match', value })).toBe('keyword');
    }
  );

  it('reads a list when every value has the same type', () => {
    expect(inferRuntimeType({ type: 'match_any', value: ['10.0.0.1', '10.0.0.0/24'] })).toBe('ip');
    expect(inferRuntimeType({ type: 'match_any', value: ['2026-09-30', '2026-10-01'] })).toBe(
      'date'
    );
  });

  it('reads a list that mixes types, or an empty list, as a keyword', () => {
    expect(inferRuntimeType({ type: 'match_any', value: ['10.0.0.1', 'dc-01'] })).toBe('keyword');
    expect(inferRuntimeType({ type: 'match_any', value: [] })).toBe('keyword');
  });

  it('reads a wildcard and an exists entry as a keyword', () => {
    expect(inferRuntimeType({ type: 'wildcard', value: '10.0.0.*' })).toBe('keyword');
    expect(inferRuntimeType({ type: 'exists' })).toBe('keyword');
  });
});
