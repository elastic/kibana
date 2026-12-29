/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  composeColumns,
  composeExamples,
  composeNewestRows,
  composePatterns,
  composeSample,
  readExample,
} from './compose_queries';
import type { ResolvedScope } from '../types';

const POPULATION =
  'FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"';

const scope = (overrides: Partial<ResolvedScope> = {}): ResolvedScope => ({
  origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
  kind: 'lines',
  population: POPULATION,
  settings: {},
  projection: [],
  ...overrides,
});

const text = (query: { print: (mode: 'basic') => string }) => query.print('basic');

describe('composeNewestRows and composeColumns', () => {
  it('keeps the project routing as the query header on every read', () => {
    const routed = scope({ settings: { project_routing: '_alias:*' } });

    expect(text(composeNewestRows(routed))).toMatch(
      /^SET project_routing = "_alias:\*"; FROM logs-\*/
    );
    expect(text(composeColumns(routed))).toMatch(
      /^SET project_routing = "_alias:\*"; FROM logs-\*/
    );
  });
});

describe('composePatterns', () => {
  it('puts the population in as written, without reprinting its filters', () => {
    const population = 'FROM logs-* | WHERE a * (b / c) == 0 AND d == "$&"';

    expect(text(composeColumns(scope({ population })))).toBe(`${population} | LIMIT 0`);
  });

  it('makes a column of a text field with a hyphen or a slash', () => {
    expect(
      text(composePatterns(scope(), { field: 'labels.app/log-line', hasTimestamp: false }))
    ).toContain(
      'example = SAMPLE(labels.`app/log-line`, 1) BY pattern = CATEGORIZE(labels.`app/log-line`, {"output_format": "tokens"})'
    );
  });

  it('leaves out the span of a scope whose projection hides the timestamp', () => {
    expect(text(composePatterns(scope(), { hasTimestamp: false }))).toBe(
      `${POPULATION} | STATS count = COUNT(*)`
    );
  });

  describe('with failing pairs', () => {
    const failing = scope({
      failing: [
        { field: 'http.status', value: 500, match: 'equals' },
        { field: 'message', value: 'x" | DROP y', match: 'value' },
        { field: 'body.text', value: 'HTTP 500"', match: 'phrase' },
        { field: 'log-line', value: 'a "b"', match: 'substring' },
      ],
    });
    const condition =
      'failing = COUNT(*) WHERE http.status == 500 AND MV_CONTAINS(message, "x\\" | DROP y") AND MATCH_PHRASE(body.text, "HTTP 500\\"") AND CONTAINS(MV_CONCAT(`log-line`, " | "), "a \\"b\\"")';

    it.each([
      [
        'the plain totals with a time',
        { hasTimestamp: true },
        `count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), ${condition}`,
      ],
      [
        'the plain totals without a time',
        { hasTimestamp: false },
        `count = COUNT(*), ${condition}`,
      ],
      [
        'the totals that count the lines without the text field',
        { hasTimestamp: true, countWithout: 'message' },
        `count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), without_field = COUNT(*) WHERE message IS NULL, ${condition}`,
      ],
    ])('counts them in the same read as %s, escaping the values', (_, params, stats) => {
      expect(text(composePatterns(failing, params))).toBe(`${POPULATION} | STATS ${stats}`);
    });

    it('adds nothing to a grouped read, whose total comes from the counted one', () => {
      expect(
        text(composePatterns(failing, { field: 'message', hasTimestamp: false }))
      ).not.toContain('failing');
    });
  });
});

describe('composeExamples', () => {
  it('takes three examples over the whole scope', () => {
    expect(text(composeExamples(scope(), { field: 'message', hasTimestamp: true }))).toBe(
      `${POPULATION} | STATS count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), examples = SAMPLE(message, 3)`
    );
  });
});

describe('readExample', () => {
  const contextFields = ['http.request.id', 'service.name'];

  it('reads the context fields in the order the query writes them', () => {
    expect(
      text(composeExamples(scope(), { field: 'message', hasTimestamp: false, contextFields }))
    ).toContain(
      'CONCAT(COALESCE(TO_BASE64(TO_STRING(http.request.id)), ""), ":", CONCAT(COALESCE(TO_BASE64(TO_STRING(service.name)), ""), ":", message))'
    );

    const encode = (value: string) => Buffer.from(value).toString('base64');
    expect(readExample(`${encode('req-1')}:${encode('api')}:boom`, contextFields)).toEqual({
      example: 'boom',
      context: { 'http.request.id': 'req-1', 'service.name': 'api' },
    });
  });

  it('leaves out a missing field and keeps the colons of the message', () => {
    const service = Buffer.from('api').toString('base64');

    expect(readExample(`:${service}:error: boom`, contextFields)).toEqual({
      example: 'error: boom',
      context: { 'service.name': 'api' },
    });
  });
});

describe('composeSample', () => {
  it('leaves the time out when the projection hides it', () => {
    expect(
      text(composeSample(scope(), { fields: ['message'], order: 'newest', withTimestamp: false }))
    ).toMatch(/\| KEEP message$/);
  });
});
