/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildTier1Result } from '../tier1/tier1_result_fixtures';
import { tier1SearchedEnvironment } from './searched_environment';

describe('tier1SearchedEnvironment', () => {
  it('is false for an empty result', () => {
    expect(tier1SearchedEnvironment(buildTier1Result())).toBe(false);
  });

  it('is false when only techniques were looked up and nothing matched', () => {
    expect(tier1SearchedEnvironment(buildTier1Result({ techniques: ['T1078.004'] }))).toBe(false);
  });

  it('is true when an indicator was queried, even with no hit', () => {
    expect(
      tier1SearchedEnvironment(
        buildTier1Result({
          iocs: [{ type: 'ip', value: '192.0.2.30' }],
          searchedIocCount: 1,
        })
      )
    ).toBe(true);
  });

  it('is false when indicators were resolved but none were queried', () => {
    expect(
      tier1SearchedEnvironment(
        buildTier1Result({ iocs: [{ type: 'hash', value: 'odd-length-hash' }] })
      )
    ).toBe(false);
  });

  it('is true when a technique-only lookup matched documents', () => {
    expect(
      tier1SearchedEnvironment(buildTier1Result({ techniques: ['T1078.004'], totalHits: 3 }))
    ).toBe(true);
  });

  it('reads an absent searched_ioc_count as zero', () => {
    const { searched_ioc_count: _count, ...wire } = buildTier1Result({
      techniques: ['T1078.004'],
    });
    expect(tier1SearchedEnvironment(wire)).toBe(false);
  });
});
