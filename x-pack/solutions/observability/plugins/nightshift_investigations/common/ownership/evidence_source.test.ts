/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeEvidenceSource } from '.';

describe('normalizeEvidenceSource', () => {
  it.each([
    ['GitHub', 'github'],
    ['  Pager-Duty ', 'pagerduty'],
    ['.pagerduty_mcp', 'pagerduty'],
    ['Rootly', 'rootly'],
    ['Elasticsearch', 'elasticsearch'],
    ['telemetry', 'elasticsearch'],
    ['SLACK', 'slack'],
  ])('maps %s to %s', (raw, id) => {
    expect(normalizeEvidenceSource(raw)).toBe(id);
  });

  it('returns nothing for an unknown id, a blank or nothing, so the page falls back', () => {
    expect(normalizeEvidenceSource('my-internal-wiki')).toBeUndefined();
    expect(normalizeEvidenceSource('  ')).toBeUndefined();
    expect(normalizeEvidenceSource(undefined)).toBeUndefined();
  });
});
