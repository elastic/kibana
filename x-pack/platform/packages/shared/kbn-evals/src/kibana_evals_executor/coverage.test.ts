/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetRunResult, TaskRun } from '../types';
import { findUncoveredRuns } from './coverage';

const taskRun = (exampleIndex: number, output: unknown): TaskRun => ({
  exampleIndex,
  repetition: 0,
  input: {},
  expected: null,
  metadata: {},
  output,
});

const transcript = { conversations: [{ id: 'default', turns: [] }] };

const evaluationRun = (experimentRunId: string, score: number | null) => ({
  name: 'correctness',
  experimentRunId,
  direction: 'maximize' as const,
  result: { score },
});

describe('findUncoveredRuns', () => {
  it('flags multi-turn runs that no evaluator scored', () => {
    const runs: DatasetRunResult['runs'] = {
      a: taskRun(0, transcript),
      b: taskRun(1, transcript),
      c: taskRun(2, { answer: 'x' }),
    };

    const { missingScores } = findUncoveredRuns({
      runs,
      evaluationRuns: [evaluationRun('a', 1), evaluationRun('b', null), evaluationRun('c', null)],
      expectedRunCount: 3,
    });

    expect(missingScores).toEqual([
      { label: 'example 1 repetition 0', multiTurn: true },
      { label: 'example 2 repetition 0', multiTurn: false },
    ]);
  });

  it('reports multi-turn runs that recorded a failure apart', () => {
    const { missingScores, failedTranscripts } = findUncoveredRuns({
      runs: { a: taskRun(0, { ...transcript, failure: { phase: 'setup', message: 'x' } }) },
      evaluationRuns: [],
      expectedRunCount: 1,
    });

    expect(missingScores).toEqual([]);
    expect(failedTranscripts).toEqual(['example 0 repetition 0 (setup)']);
  });

  it('flags runs that never produced a result', () => {
    const { missingScores } = findUncoveredRuns({
      runs: {},
      evaluationRuns: [],
      expectedRunCount: 2,
    });
    expect(missingScores).toEqual([{ label: '2 run(s) without a result', multiTurn: true }]);
  });
});
