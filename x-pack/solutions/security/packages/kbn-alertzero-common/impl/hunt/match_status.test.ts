/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntResult } from '../schemas/hunt/hunt_result';
import { findingMatchStatus, isUnlinkedExecution } from './match_status';

type Behavior = NonNullable<HuntResult['tier2']>['behaviors'][number];

const behavior = (execution: Behavior['execution']): Behavior => ({
  technique_id: 'T1053.005',
  tactic_ids: ['TA0003'],
  confidence: 0.8,
  title: 'Hunt: Scheduled Task (T1053.005)',
  execution,
});

const unlinkedRows = behavior({
  executed: true,
  row_count: 3,
  hit: false,
  inconclusive_reason: 'unlinked_to_report',
});

const resultWith = (hasConfirmedHit: boolean, behaviors: Behavior[] | undefined): HuntResult => ({
  has_confirmed_hit: hasConfirmedHit,
  hit_sources: hasConfirmedHit ? ['tier1'] : [],
  time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
  tier1: {
    status: hasConfirmedHit ? 'environment_hits_found' : 'no_environment_hits',
    counts: {
      total_hits: hasConfirmedHit ? 1 : 0,
      returned_hits: hasConfirmedHit ? 1 : 0,
      affected_hosts: 0,
      affected_users: 0,
    },
    per_index: [],
  },
  ...(behaviors ? { tier2: { status: 'behaviors_proposed', behaviors } } : {}),
});

describe('findingMatchStatus', () => {
  it('is confirmed for a confirmed hit, even beside a behavior whose rows were not tied to the report', () => {
    expect(findingMatchStatus(resultWith(true, [unlinkedRows]))).toBe('confirmed');
  });

  it('needs review when a behavior matched rows that nothing ties to the report', () => {
    expect(
      findingMatchStatus(
        resultWith(false, [behavior({ executed: true, row_count: 0, hit: false }), unlinkedRows])
      )
    ).toBe('needs_review');
  });

  it('is neither when no behavior matched untied rows', () => {
    expect(
      findingMatchStatus(
        resultWith(false, [
          behavior({ executed: true, row_count: 0, hit: false }),
          behavior({
            executed: true,
            row_count: 4,
            hit: false,
            inconclusive_reason: 'rows_unclassifiable',
          }),
        ])
      )
    ).toBeUndefined();
  });

  it('is neither when the hunt proposed no behaviors', () => {
    expect(findingMatchStatus(resultWith(false, undefined))).toBeUndefined();
  });
});

describe('isUnlinkedExecution', () => {
  it.each([
    [{ executed: true, row_count: 3, hit: false, inconclusive_reason: 'unlinked_to_report' }, true],
    [{ executed: true, row_count: 3, hit: false, inconclusive_reason: 'execute_failed' }, false],
    [{ executed: true, row_count: 0, hit: false, inconclusive_reason: undefined }, false],
    [undefined, false],
  ])('reads %j as %s', (execution, expected) => {
    expect(isUnlinkedExecution(execution)).toBe(expected);
  });
});
