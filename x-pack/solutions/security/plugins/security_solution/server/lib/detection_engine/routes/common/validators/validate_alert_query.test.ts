/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  hasExactlyOneAlertSelector,
  MAX_ALERT_QUERY_DEPTH,
  MAX_ALERT_QUERY_SIZE_BYTES,
  validateAlertQuery,
} from './validate_alert_query';

const nestedQuery = (depth: number): Record<string, unknown> =>
  depth <= 1 ? {} : { bool: nestedQuery(depth - 1) };

// `{"a":"` and `"}` add 8 bytes around the padding.
const queryOfSize = (bytes: number): Record<string, unknown> => ({ a: 'x'.repeat(bytes - 8) });

describe('validateAlertQuery', () => {
  it('accepts a typical alert filter', () => {
    const query = {
      bool: { filter: [{ term: { 'kibana.alert.workflow_status': 'open' } }], must_not: [] },
    };

    expect(validateAlertQuery(query)).toBeUndefined();
  });

  it('accepts a query nested exactly to the depth limit', () => {
    expect(validateAlertQuery(nestedQuery(MAX_ALERT_QUERY_DEPTH))).toBeUndefined();
  });

  it('rejects a query nested one level beyond the depth limit', () => {
    // Encoding WHY: a deeply nested bool query is expensive for Elasticsearch to parse and run.
    expect(validateAlertQuery(nestedQuery(MAX_ALERT_QUERY_DEPTH + 1))).toBe(
      `The query is nested deeper than the limit of ${MAX_ALERT_QUERY_DEPTH} levels.`
    );
  });

  it('counts arrays as nesting levels', () => {
    let query: unknown = {};
    for (let i = 0; i < MAX_ALERT_QUERY_DEPTH; i++) {
      query = [query];
    }

    expect(validateAlertQuery({ should: query } as Record<string, unknown>)).toContain(
      'nested deeper'
    );
  });

  it('accepts a query exactly at the size limit', () => {
    expect(validateAlertQuery(queryOfSize(MAX_ALERT_QUERY_SIZE_BYTES))).toBeUndefined();
  });

  it('rejects a query one byte over the size limit', () => {
    expect(validateAlertQuery(queryOfSize(MAX_ALERT_QUERY_SIZE_BYTES + 1))).toBe(
      `The query is larger than the limit of ${MAX_ALERT_QUERY_SIZE_BYTES} bytes.`
    );
  });

  it('measures the size in bytes, not characters', () => {
    // Encoding WHY: each "é" is 2 bytes in UTF-8. A character count would let it past the limit.
    const query = { a: 'é'.repeat(MAX_ALERT_QUERY_SIZE_BYTES / 2) };

    expect(validateAlertQuery(query)).toContain('larger than the limit');
  });
});

describe('hasExactlyOneAlertSelector', () => {
  it.each([
    ['only ids', { ids: ['a'] }, true],
    ['only query', { query: {} }, true],
    ['both ids and query', { ids: ['a'], query: {} }, false],
    ['neither', { assignees: { add: [], remove: [] } }, false],
  ])('returns the expected result for %s', (_name, body, expected) => {
    expect(hasExactlyOneAlertSelector(body)).toBe(expected);
  });
});
