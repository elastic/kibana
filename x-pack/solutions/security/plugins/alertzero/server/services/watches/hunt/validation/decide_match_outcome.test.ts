/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decideMatchOutcome, type MatchOutcomeInput } from './decide_match_outcome';

const UNDER_THE_LIMIT = {
  budgetSpent: false,
  callFailed: false,
  rowLimitReached: false,
  rowsMatched: 3,
  rowsShown: 3,
};
const AT_THE_LIMIT = { ...UNDER_THE_LIMIT, rowLimitReached: true, rowsMatched: 25, rowsShown: 25 };
const MORE_MATCHED_THAN_SHOWN = { ...UNDER_THE_LIMIT, rowsMatched: 30, rowsShown: 25 };

describe('decideMatchOutcome', () => {
  it.each<[string, MatchOutcomeInput, ReturnType<typeof decideMatchOutcome>]>([
    [
      'no call made under the limit, because the deadline was too close',
      { ...UNDER_THE_LIMIT, budgetSpent: true },
      { outcome: 'needs_review', severity: 'low', reason_code: 'not_validated' },
    ],
    [
      'no call made under the limit, even with more rows matched than shown',
      { ...MORE_MATCHED_THAN_SHOWN, budgetSpent: true },
      { outcome: 'needs_review', severity: 'low', reason_code: 'not_validated' },
    ],
    [
      'a call that failed',
      { ...UNDER_THE_LIMIT, callFailed: true },
      { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
    ],
    [
      'a call that failed at the limit',
      { ...AT_THE_LIMIT, callFailed: true },
      { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
    ],
    [
      'at the limit, no call made',
      AT_THE_LIMIT,
      { outcome: 'needs_review', severity: 'low', reason_code: 'row_limit' },
    ],
    [
      'at the limit, the verdict kept when a call was made',
      { ...AT_THE_LIMIT, verdict: 'needs_more_work', severity: 'critical' },
      {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'row_limit',
        verdict: 'needs_more_work',
      },
    ],
    [
      'more rows matched than shown, the verdict kept',
      { ...MORE_MATCHED_THAN_SHOWN, verdict: 'needs_more_work', severity: 'high' },
      {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'row_limit',
        verdict: 'needs_more_work',
      },
    ],
    [
      'an attack verdict with every matched row shown, at the severity the model gave',
      { ...UNDER_THE_LIMIT, verdict: 'needs_more_work', severity: 'high' },
      { outcome: 'suspected', severity: 'high', reason_code: 'attack', verdict: 'needs_more_work' },
    ],
    [
      'an attack verdict the model rated low',
      { ...UNDER_THE_LIMIT, verdict: 'needs_more_work', severity: 'low' },
      { outcome: 'suspected', severity: 'low', reason_code: 'attack', verdict: 'needs_more_work' },
    ],
    [
      'a routine verdict, whatever the severity',
      { ...UNDER_THE_LIMIT, verdict: 'not_important', severity: 'critical' },
      {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'read_as_routine',
        verdict: 'not_important',
      },
    ],
    [
      'an inconclusive verdict',
      { ...UNDER_THE_LIMIT, verdict: 'inconclusive', severity: 'medium' },
      {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'inconclusive',
        verdict: 'inconclusive',
      },
    ],
  ])('settles %s', (_name, input, expected) => {
    expect(decideMatchOutcome(input)).toEqual(expected);
  });

  it('is a Suspected hit only for an attack verdict with every matched row shown, and low otherwise', () => {
    const callsOn = (rows: typeof UNDER_THE_LIMIT): MatchOutcomeInput[] => [
      rows,
      { ...rows, callFailed: true },
      { ...rows, verdict: 'needs_more_work', severity: 'critical' },
      { ...rows, verdict: 'not_important', severity: 'critical' },
      { ...rows, verdict: 'inconclusive', severity: 'critical' },
    ];
    const outcomes = [true, false].flatMap((budgetSpent) =>
      [UNDER_THE_LIMIT, AT_THE_LIMIT, MORE_MATCHED_THAN_SHOWN].flatMap((rows) =>
        callsOn({ ...rows, budgetSpent }).map((input) => {
          const suspected = rows === UNDER_THE_LIMIT && input.verdict === 'needs_more_work';
          return { input, expected: suspected ? 'suspected critical' : 'needs_review low' };
        })
      )
    );

    expect(
      outcomes.map(({ input }) => {
        const { outcome, severity } = decideMatchOutcome(input);
        return `${outcome} ${severity}`;
      })
    ).toEqual(outcomes.map(({ expected }) => expected));
  });
});
