/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntResult } from '../schemas/hunt/hunt_result';
import {
  findingMatchStatus,
  findingMatchValidation,
  isUnconfirmedStatus,
  isUnlinkedExecution,
} from './match_status';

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

type Validation = NonNullable<NonNullable<Behavior['unlinked_match']>['validation']>;

const validatedAs = (validation: Validation): Behavior => ({
  ...unlinkedRows,
  unlinked_match: { hosts: ['host-1'], validation },
});

const suspected: Validation = {
  outcome: 'suspected',
  severity: 'high',
  reason_code: 'attack',
  verdict: 'needs_more_work',
};
const routine: Validation = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'read_as_routine',
  verdict: 'not_important',
};
const suspectedRows = validatedAs(suspected);
const routineRows = validatedAs(routine);

const noRows = behavior({ executed: true, row_count: 0, hit: false });
const unclassifiable = behavior({
  executed: true,
  row_count: 4,
  hit: false,
  inconclusive_reason: 'rows_unclassifiable',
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
  it.each([
    [
      'confirmed for a confirmed hit, even beside a behavior whose rows were not tied to the report',
      true,
      [unlinkedRows],
      'confirmed',
    ],
    [
      'needs_review when a behavior matched rows that nothing ties to the report',
      false,
      [noRows, unlinkedRows],
      'needs_review',
    ],
    [
      'suspected when the model read a match as an attack',
      false,
      [noRows, suspectedRows],
      'suspected',
    ],
    ['needs_review when the model left a match for review', false, [routineRows], 'needs_review'],
    ['confirmed for a confirmed hit beside a suspected match', true, [suspectedRows], 'confirmed'],
    ['neither when no behavior matched untied rows', false, [noRows, unclassifiable], undefined],
    ['neither when the hunt proposed no behaviors', false, undefined, undefined],
  ])('is %s', (_name, hasConfirmedHit, behaviors, expected) => {
    expect(findingMatchStatus(resultWith(hasConfirmedHit, behaviors))).toBe(expected);
  });
});

describe('findingMatchValidation', () => {
  it.each([
    ['reads the validation on the match', [routineRows], routine],
    [
      'prefers a Suspected hit over a match that needs review',
      [routineRows, suspectedRows],
      suspected,
    ],
    [
      'reads none on a match no model has checked',
      [{ ...unlinkedRows, unlinked_match: { hosts: ['host-1'] } }],
      undefined,
    ],
    [
      'reads none on a behavior that is not a match',
      [{ ...unclassifiable, unlinked_match: { hosts: ['host-1'], validation: suspected } }],
      undefined,
    ],
    ['reads none on a hunt result with no Behavior Hunt', undefined, undefined],
  ])('%s', (_name, behaviors, expected) => {
    expect(findingMatchValidation(resultWith(false, behaviors))).toEqual(expected);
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

describe('isUnconfirmedStatus', () => {
  it.each([
    ['needs_review', true],
    ['suspected', true],
    ['confirmed', false],
    [undefined, false],
  ] as const)('reads %s as %s', (status, expected) => {
    expect(isUnconfirmedStatus(status)).toBe(expected);
  });
});
