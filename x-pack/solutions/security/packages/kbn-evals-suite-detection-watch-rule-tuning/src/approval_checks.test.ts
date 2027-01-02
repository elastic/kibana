/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  backtestProblem,
  isSweepFalsePositive,
  reviewTotalsMismatch,
  tagShortfall,
} from './approval_checks';

describe('tagShortfall', () => {
  const tagged = ['reviewed', 'applied'];

  it('accepts exactly the seeded number of alerts, all tagged', () => {
    expect(tagShortfall([tagged, tagged], 'applied', 2)).toBeUndefined();
  });

  it('rejects fewer alerts than were seeded, even when all of them are tagged', () => {
    expect(tagShortfall([tagged], 'applied', 2)).toBe(
      '1 of 2 seeded alert(s) carried applied (1 alert(s) found)'
    );
  });

  it('counts the tagged alerts when only some lack the tag', () => {
    expect(tagShortfall([tagged, []], 'applied', 2)).toBe(
      '1 of 2 seeded alert(s) carried applied (2 alert(s) found)'
    );
  });

  it('rejects an extra untagged alert beside all the seeded ones', () => {
    expect(tagShortfall([tagged, tagged, []], 'applied', 2)).toBe(
      '2 of 2 seeded alert(s) carried applied (3 alert(s) found)'
    );
  });
});

describe('isSweepFalsePositive', () => {
  it('matches the sweep screen query', () => {
    const closed = { 'kibana.alert.workflow_status': 'closed' };
    expect(
      isSweepFalsePositive({ ...closed, 'kibana.alert.workflow_reason': 'false_positive' })
    ).toBe(true);
    expect(isSweepFalsePositive({ 'kibana.alert.workflow_tags': ['az:model_fp'] })).toBe(true);
    expect(isSweepFalsePositive(closed)).toBe(false);
    expect(
      isSweepFalsePositive({
        'kibana.alert.workflow_status': 'open',
        'kibana.alert.workflow_reason': 'false_positive',
      })
    ).toBe(false);
  });
});

describe('reviewTotalsMismatch', () => {
  const expected = { total: 5, fp: 5 };

  it('accepts matching totals', () => {
    expect(
      reviewTotalsMismatch({ total_alert_count: 5, total_fp_count: 5 }, expected)
    ).toBeUndefined();
  });

  it('states what was expected and received', () => {
    expect(reviewTotalsMismatch({ total_alert_count: 0, total_fp_count: 0 }, expected)).toBe(
      'expected total_alert_count=5, total_fp_count=5; ' +
        'received total_alert_count=0, total_fp_count=0'
    );
  });

  it.each([
    ['total', { total_alert_count: 4, total_fp_count: 5 }],
    ['false-positive count', { total_alert_count: 5, total_fp_count: 4 }],
  ])('rejects when only the %s is wrong', (_, inputs) => {
    expect(reviewTotalsMismatch(inputs, expected)).toBeDefined();
  });

  it('rejects absent inputs', () => {
    expect(reviewTotalsMismatch(undefined, expected)).toContain(
      'received total_alert_count=undefined'
    );
  });
});

describe('backtestProblem', () => {
  const ran = {
    current_succeeded: true,
    proposed_succeeded: true,
    no_matching_indices: false,
    current_alert_count: 8,
  };

  it('accepts a backtest that counted alerts', () => {
    expect(backtestProblem(ran)).toBeUndefined();
  });

  it.each([
    ['the step never ran', undefined],
    ['no index matched', { ...ran, no_matching_indices: true }],
    ['the current preview failed', { ...ran, current_succeeded: false }],
    ['the proposed preview failed', { ...ran, proposed_succeeded: false }],
    ['the current preview was aborted', { ...ran, current_is_aborted: true }],
    ['the proposed preview was aborted', { ...ran, proposed_is_aborted: true }],
    ['there was nothing to count', { ...ran, current_alert_count: 0 }],
  ])('rejects when %s', (_, outcome) => {
    expect(backtestProblem(outcome)).toBeDefined();
  });
});
