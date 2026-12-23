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

// The reads themselves run against Elasticsearch in the grounding integration test; these cover
// what a single local cluster cannot show.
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
  it('makes a column of a text field with a hyphen or a slash', () => {
    expect(
      text(composePatterns(scope(), { field: 'labels.app/log-line', hasTimestamp: false }))
    ).toContain(
      'example = SAMPLE(labels.`app/log-line`, 1) BY pattern = CATEGORIZE(labels.`app/log-line`)'
    );
  });

  it('leaves out the span of a scope whose projection hides the timestamp', () => {
    expect(text(composePatterns(scope(), { hasTimestamp: false }))).toBe(
      `${POPULATION} | STATS count = COUNT(*)`
    );
  });
});

describe('composeExamples', () => {
  it('takes three examples over the whole scope', () => {
    expect(text(composeExamples(scope(), { field: 'message', hasTimestamp: true }))).toBe(
      `${POPULATION} | STATS count = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp), examples = SAMPLE(message, 3)`
    );
  });
});

describe('composeSample', () => {
  it('leaves the time out when the projection hides it', () => {
    expect(
      text(composeSample(scope(), { fields: ['message'], order: 'newest', withTimestamp: false }))
    ).toMatch(/\| KEEP message$/);
  });
});
