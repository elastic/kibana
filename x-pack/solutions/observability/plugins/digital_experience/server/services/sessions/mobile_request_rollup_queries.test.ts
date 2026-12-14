/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ROLLUP_KEY_COLUMNS,
  mobileRequestRollupQuery,
  mobileRequestWindowCountsQuery,
} from './mobile_request_rollup_queries';

const RANGE = { from: '2026-11-10T10:00:00.000Z', to: '2026-11-10T11:00:00.000Z' };

const flat = (query: string) => query.replace(/\s+/g, ' ');

describe('mobileRequestRollupQuery', () => {
  const { query, params } = mobileRequestRollupQuery(RANGE, 500);
  const text = flat(query);

  it('reads the mobile request spans that started in the range', () => {
    expect(text).toContain('traces-*.otel-*');
    expect(text).toContain('@timestamp >= ?rollup_from AND @timestamp < ?rollup_to');
    expect(params).toEqual([{ rollup_from: RANGE.from }, { rollup_to: RANGE.to }]);
  });

  it('counts each span once by its trace and span ids, keeping its copies for raw_spans', () => {
    const perSpan = text.indexOf('BY trace_id = trace_id, span_id = span_id');
    const perWindow = text.indexOf('window_start = DATE_TRUNC(');

    expect(perSpan).toBeGreaterThan(-1);
    expect(perSpan).toBeLessThan(perWindow);
    expect(text).toContain('copies = COUNT(*)');
    expect(text).toContain('raw_spans = SUM(copies)');
  });

  it('rolls up by one-minute window from when the request started', () => {
    expect(text).toContain('window_start = DATE_TRUNC(1 minutes, started_at)');
    expect(text).toContain('started_at = MIN(@timestamp)');
  });

  it('groups by every key column and whole millisecond of duration', () => {
    expect(text).toContain(`BY ${ROLLUP_KEY_COLUMNS.join(', ')}, ms`);
    expect(text).toContain('ms = TO_LONG(ROUND(');
  });

  it('keeps the slowest traced request and the slowest traced failure as samples', () => {
    expect(text).toContain('slowest_sample = TOP(');
    expect(text).toContain('slowest_failed_sample = TOP(');
    expect(text).toContain('WHERE trace_id IS NOT NULL AND is_failure');
  });

  it('leaves spans without a span id out', () => {
    expect(text).toContain('AND span_id IS NOT NULL');
  });

  it('sorts on a page key of the key columns and the duration, and limits the rows explicitly', () => {
    expect(text).toContain('cursor_ms = COALESCE(ms, -1)');
    expect(text).toContain('SORT page_key, cursor_ms | LIMIT 500');
    expect(text).not.toContain('WHERE page_key >');
  });

  it('length-prefixes each key column in the page key, so no text can make two keys meet', () => {
    // ("prod\nblue", "eu") and ("prod", "blue\neu") would join the same; prefixed they don't.
    for (const column of ROLLUP_KEY_COLUMNS) {
      expect(text).toContain(
        `CASE(${column} IS NULL, "-", CONCAT(TO_STRING(LENGTH(TO_STRING(${column}))), ":", TO_STRING(${column})))`
      );
    }
    expect(text).not.toContain('COALESCE(TO_STRING(window_start), "")');
  });

  it('reads a later page after the last row of the one before, within its key too', () => {
    const page = mobileRequestRollupQuery(RANGE, 500, { key: 'last-key', ms: 120 });
    const pageText = flat(page.query);

    expect(pageText).toContain(
      'WHERE page_key > ?rollup_after_key OR page_key == ?p3 AND cursor_ms > ?rollup_after_ms'
    );
    expect(pageText.indexOf('WHERE page_key >')).toBeLessThan(pageText.indexOf('SORT page_key'));
    expect(page.params).toEqual([
      { rollup_from: RANGE.from },
      { rollup_to: RANGE.to },
      { rollup_after_key: 'last-key' },
      { p3: 'last-key' },
      { rollup_after_ms: 120 },
    ]);
  });

  it('drops the cancelled markers it is given, and none by default', () => {
    expect(text).not.toContain('"Cancelled"');
    expect(flat(mobileRequestRollupQuery(RANGE, 500, undefined, ['Cancelled']).query)).toContain(
      '"Cancelled"'
    );
  });
});

describe('mobileRequestWindowCountsQuery', () => {
  const { query, params } = mobileRequestWindowCountsQuery(RANGE, 300);
  const text = flat(query);

  it('counts every request span per window, retried copies included', () => {
    expect(text).toContain('spans = COUNT(*) BY window_start = DATE_TRUNC(1 minutes, @timestamp)');
    expect(text).not.toContain('span_id = span_id');
    expect(text).toContain('AND span_id IS NOT NULL');
    expect(text).toContain('LIMIT 300');
    expect(params).toEqual([{ rollup_from: RANGE.from }, { rollup_to: RANGE.to }]);
  });

  it('drops the cancelled markers it is given', () => {
    expect(flat(mobileRequestWindowCountsQuery(RANGE, 300, ['Cancelled']).query)).toContain(
      '"Cancelled"'
    );
  });
});
