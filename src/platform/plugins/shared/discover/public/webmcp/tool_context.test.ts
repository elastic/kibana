/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FetchStatus } from '../application/types';
import { encodeTarget, modeOf, targetMatches, type DiscoverToolSnapshot } from './tool_context';

const snapshot = (overrides: Partial<DiscoverToolSnapshot> = {}): DiscoverToolSnapshot => ({
  tabId: 'tab-1',
  query: { esql: 'FROM logs | LIMIT 10' },
  timeRange: { from: 'now-15m', to: 'now' },
  fetchStatus: FetchStatus.COMPLETE,
  ...overrides,
});

describe('tool_context', () => {
  it('classifies the mode from the query shape', () => {
    expect(modeOf({ esql: 'FROM a' })).toBe('esql');
    expect(modeOf({ query: 'a:b', language: 'kuery' })).toBe('dataView');
    expect(modeOf(undefined)).toBe('dataView');
  });

  it('produces a stable target for the same state and a different one when state changes', () => {
    const base = encodeTarget(snapshot());
    expect(encodeTarget(snapshot())).toBe(base);
    expect(encodeTarget(snapshot({ tabId: 'tab-2' }))).not.toBe(base);
    expect(encodeTarget(snapshot({ query: { esql: 'FROM other' } }))).not.toBe(base);
    expect(encodeTarget(snapshot({ timeRange: { from: 'now-1h', to: 'now' } }))).not.toBe(base);
    expect(encodeTarget(snapshot({ query: { query: '', language: 'kuery' } }))).not.toBe(base);
  });

  it('does not change the target when only fetch status changes', () => {
    expect(encodeTarget(snapshot({ fetchStatus: FetchStatus.LOADING }))).toBe(
      encodeTarget(snapshot())
    );
  });

  it('never embeds query text in the target', () => {
    expect(encodeTarget(snapshot({ query: { esql: 'FROM secret_index' } }))).not.toContain(
      'secret'
    );
  });

  it('matches a target against the current snapshot', () => {
    const target = encodeTarget(snapshot());
    expect(targetMatches(target, snapshot())).toBe(true);
    expect(targetMatches(target, snapshot({ tabId: 'tab-2' }))).toBe(false);
  });
});
