/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { computeRuleId } from './compute_rule_id';

describe('computeRuleId', () => {
  // Fixed values were generated with object-hash 3.0.0. Rules created before the upgrade keep these IDs.
  it.each([
    [
      'default',
      'logs.otel',
      'q-1',
      'FROM logs | WHERE status >= 500',
      '424612d5-b888-5309-b803-2a2fd61192ed',
    ],
    [
      'my-space',
      'logs-ecs',
      'query_é😀',
      'FROM logs-* | STATS count() BY host.name',
      '6641feb3-78bb-5a08-a76e-6e4816bb2e8f',
    ],
  ])('keeps the stored rule ID for %s/%s/%s', (spaceId, sourceId, queryId, esqlQuery, expected) => {
    expect(computeRuleId(spaceId, sourceId, queryId, esqlQuery)).toBe(expected);
  });

  it('returns different IDs for the same source in different spaces', () => {
    expect(computeRuleId('space-a', 'logs.otel', 'q-1', 'FROM logs')).not.toBe(
      computeRuleId('space-b', 'logs.otel', 'q-1', 'FROM logs')
    );
  });
});
