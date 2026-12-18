/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import {
  clearRequestedInvestigation,
  clearRequestedInvestigationIfFinished,
  getRequestedInvestigationsStorageKey,
  markInvestigationRequested,
  markRequestedInvestigationsRunning,
  useRequestedInvestigations,
} from './requested_investigations_store';

const BASE_PATH = '/s/space-a';
const DAY_MS = 24 * 60 * 60 * 1000;

const readStored = (basePath = BASE_PATH): unknown =>
  JSON.parse(window.localStorage.getItem(getRequestedInvestigationsStorageKey(basePath)) ?? 'null');

describe('requested investigations store', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('records a request per space, replacing an earlier request for the same investigation', () => {
    markInvestigationRequested(BASE_PATH, 'inv-1', 1_000);
    markInvestigationRequested(BASE_PATH, 'inv-2', 2_000);
    markInvestigationRequested(BASE_PATH, 'inv-1', 3_000);

    expect(readStored()).toEqual([
      { id: 'inv-2', requestedAt: 2_000 },
      { id: 'inv-1', requestedAt: 3_000 },
    ]);
    expect(readStored('/s/space-b')).toBeNull();
  });

  it('forgets requests older than a week when it next writes', () => {
    const now = 10 * DAY_MS;
    markInvestigationRequested(BASE_PATH, 'old', now - 8 * DAY_MS);
    markInvestigationRequested(BASE_PATH, 'recent', now);

    expect(readStored()).toEqual([{ id: 'recent', requestedAt: now }]);
  });

  it('keeps at most 50 requests, dropping the oldest', () => {
    const now = Date.now();
    for (let i = 0; i < 55; i++) {
      markInvestigationRequested(BASE_PATH, `inv-${i}`, now + i);
    }

    const stored = readStored() as Array<{ id: string }>;
    expect(stored).toHaveLength(50);
    expect(stored[0].id).toBe('inv-5');
  });

  it('marks requests seen running, and clears one once viewed', () => {
    const now = Date.now();
    markInvestigationRequested(BASE_PATH, 'inv-1', now);
    markInvestigationRequested(BASE_PATH, 'inv-2', now);

    markRequestedInvestigationsRunning(BASE_PATH, ['inv-1', 'unknown']);
    clearRequestedInvestigation(BASE_PATH, 'inv-2');

    expect(readStored()).toEqual([{ id: 'inv-1', requestedAt: now, seenRunning: true }]);
  });

  it('clears a request opened elsewhere only once its result is there', () => {
    const now = Date.now();
    const summary = (id: string, inProgress: boolean, updatedAt: number) =>
      ({
        id,
        in_progress: inProgress,
        updated_at: new Date(updatedAt).toISOString(),
      }) as InvestigationSummary;
    markInvestigationRequested(BASE_PATH, 'running', now);
    markInvestigationRequested(BASE_PATH, 'stale', now);
    markInvestigationRequested(BASE_PATH, 'finished', now);

    clearRequestedInvestigationIfFinished(BASE_PATH, summary('running', true, now + 1_000));
    // Finished before the request: the follow-up's run is not recorded yet.
    clearRequestedInvestigationIfFinished(BASE_PATH, summary('stale', false, now - 1_000));
    clearRequestedInvestigationIfFinished(BASE_PATH, summary('finished', false, now + 1_000));

    expect(readStored()).toEqual([
      { id: 'running', requestedAt: now },
      { id: 'stale', requestedAt: now },
    ]);
  });

  it('ignores a malformed stored value', () => {
    window.localStorage.setItem(getRequestedInvestigationsStorageKey(BASE_PATH), '{not json');
    const { result } = renderHook(() => useRequestedInvestigations(BASE_PATH));

    expect(result.current).toEqual([]);
  });

  it('re-renders subscribers on every write', () => {
    const { result } = renderHook(() => useRequestedInvestigations(BASE_PATH));
    expect(result.current).toEqual([]);

    act(() => markInvestigationRequested(BASE_PATH, 'inv-1', Date.now()));
    expect(result.current.map(({ id }) => id)).toEqual(['inv-1']);

    act(() => clearRequestedInvestigation(BASE_PATH, 'inv-1'));
    expect(result.current).toEqual([]);
  });
});
