/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MustCondition } from './query_clauses';
import { shouldBeOneOf, mustBeAllOf, filterDownBy, matchesClauses } from './query_clauses';

describe('matchesClauses', () => {
  test('merges multiple types of Bool Clauses into one', () => {
    const TaskWithSchedule = {
      exists: { field: 'task.schedule' },
    };

    const IdleTaskWithExpiredRunAt: MustCondition = {
      bool: {
        must: [{ term: { 'task.status': 'idle' } }, { range: { 'task.runAt': { lte: 'now' } } }],
      },
    };

    const RunningTask: MustCondition = {
      bool: {
        must: [{ term: { 'task.status': 'running' } }],
      },
    };

    expect(
      matchesClauses(
        mustBeAllOf(TaskWithSchedule),
        undefined,
        shouldBeOneOf(RunningTask, IdleTaskWithExpiredRunAt)
      )
    ).toMatchObject({
      bool: {
        must: [TaskWithSchedule],
        should: [RunningTask, IdleTaskWithExpiredRunAt],
      },
    });
  });
  test('joins clauses that share a must, filter or must_not key instead of overwriting them', () => {
    const first = { term: { 'task.status': 'idle' } };
    const second = { term: { 'task.enabled': true } };

    expect(
      matchesClauses(
        mustBeAllOf(first),
        filterDownBy(first),
        { bool: { must_not: [first] } },
        mustBeAllOf(second),
        filterDownBy(second),
        { bool: { must_not: second } }
      )
    ).toEqual({
      bool: {
        must: [first, second],
        filter: [first, second],
        must_not: [first, second],
      },
    });
  });

  test('throws when a key that cannot be joined is set by more than one clause', () => {
    const first = { term: { 'task.status': 'idle' } };
    const second = { term: { 'task.status': 'running' } };

    expect(() => matchesClauses(shouldBeOneOf(first), shouldBeOneOf(second))).toThrow(
      'Unable to merge bool clauses: "should" is set by more than one clause'
    );
  });
});
