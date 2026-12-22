/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { compileMatchCountBreachQuery } from './match_count_query_compiler';
import { METRIC_SERIES_CLOSED_BUCKETS, METRIC_SERIES_LIMIT } from './metric_series_contract';

describe('compileMatchCountBreachQuery', () => {
  it('compiles a MATCH KI into a closed-minute count series', () => {
    const compiled = compileMatchCountBreachQuery(
      'FROM logs-* | WHERE level == "error"',
      '@timestamp'
    );

    expect(compiled).toContain('FROM logs-*');
    expect(compiled).not.toContain('?_tend');
    expect(compiled).toContain(
      'STATS metric_value = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)'
    );
    expect(compiled).toContain(
      `WHERE bucket < DATE_TRUNC(1 minute, NOW()) AND bucket >= DATE_TRUNC(1 minute, NOW()) - ${METRIC_SERIES_CLOSED_BUCKETS} minutes`
    );
    expect(compiled).toContain('KEEP bucket, metric_value');
    expect(compiled).toContain('SORT bucket DESC');
    expect(compiled).toContain(`LIMIT ${METRIC_SERIES_LIMIT}`);
    expect(compiled).not.toContain('TO_LONG');
    expect(compiled).not.toContain('DATE_FORMAT');
    expect(compiled).not.toContain('SORT bucket ASC');
  });

  it('fails closed for STATS and non-filter MATCH shapes', () => {
    expect(() =>
      compileMatchCountBreachQuery(
        'FROM logs | STATS c = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)',
        '@timestamp'
      )
    ).toThrow(/filter-only/);

    expect(() =>
      compileMatchCountBreachQuery(
        'FROM logs-* | KEEP message | WHERE level == "error"',
        '@timestamp'
      )
    ).toThrow(/filter-only/);

    expect(() =>
      compileMatchCountBreachQuery(
        'FROM logs-* | WHERE level == "error" | SORT @timestamp DESC | LIMIT 10',
        '@timestamp'
      )
    ).toThrow(/filter-only/);
  });

  it('fails closed for queries with parser errors', () => {
    expect(() =>
      compileMatchCountBreachQuery('FROM logs-* | WHERE message == "queue full', '@timestamp')
    ).toThrow(/filter-only/);
  });

  it('emits parseable ES|QL when the KI ends in a line comment', () => {
    const compiled = compileMatchCountBreachQuery(
      'FROM logs-* | WHERE level == "error" // note',
      '@timestamp'
    );

    expect(compiled.split('\n| ')[0]).toBe('FROM logs-* | WHERE level == "error" // note');
    expect(Parser.parse(compiled).errors).toHaveLength(0);
  });

  it('preserves a pipe inside a WHERE literal and emits valid ES|QL', () => {
    const compiled = compileMatchCountBreachQuery(
      'FROM logs-* | WHERE message == "queue full | LIMIT exceeded"',
      '@timestamp'
    );

    expect(compiled.split('\n| ')[0]).toBe(
      'FROM logs-* | WHERE message == "queue full | LIMIT exceeded"'
    );
    expect(Parser.parse(compiled).errors).toHaveLength(0);
  });
});
