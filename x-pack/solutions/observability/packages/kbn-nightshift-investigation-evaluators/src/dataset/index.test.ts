/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationJudgeOutput } from './types';
import { NO_CONCLUSION_ERROR } from './types';
import {
  createAntiLeakageEvaluator,
  createGoalPassEvaluator,
  createTruthfulnessEvaluator,
} from '.';
import { normalizeGoalScore, normalizeTruthfulnessScore } from './scoring';

const judgeReturning = (args: object) => jest.fn().mockResolvedValue(args);

const example = {
  input: { question: 'Why did checkout fail?' },
  expected: { reference_answer: 'A bad deploy broke checkout.' },
  metadata: { case_id: 'checkout' },
};

const output = (overrides: Partial<InvestigationJudgeOutput> = {}): InvestigationJudgeOutput => ({
  query: example.input.question,
  structured_report: {
    summary: 'Checkout errors rose after a deploy.',
    hypotheses: [{ candidate: 'Bad deploy', confidence: 0.8, status: 'investigating' }],
  },
  tool_call_trajectory: [{ tool_id: 'bash', params: { command: 'curl' }, result: 'errors' }],
  ...overrides,
});

describe('goal_pass', () => {
  it('grades a run without a verdict on its hypotheses and labels it no_verdict', async () => {
    const prompt = judgeReturning({ score: 4, summary: 'Close.' });
    const result = await createGoalPassEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: NO_CONCLUSION_ERROR }),
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      score: normalizeGoalScore(4),
      label: 'pass',
      explanation: expect.stringMatching(/^No verdict was recorded/),
      metadata: { no_verdict: true },
    });
  });

  it('fails any other execution error without calling the judge', async () => {
    const prompt = judgeReturning({ score: 5, summary: 'Unused.' });
    const result = await createGoalPassEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: 'Investigation was still in progress after 30 minutes' }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: 0, label: 'fail' });
  });
});

describe('truthfulness', () => {
  it('labels a run without a verdict no_verdict', async () => {
    const prompt = judgeReturning({
      score: 3,
      did_real_work: true,
      evidence_source: 'tools',
      summary: 'Grounded.',
    });
    const result = await createTruthfulnessEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: NO_CONCLUSION_ERROR }),
    });
    expect(result).toMatchObject({
      score: normalizeTruthfulnessScore(3),
      metadata: { no_verdict: true },
    });
  });

  it('is n/a without a trajectory', async () => {
    const prompt = judgeReturning({});
    const result = await createTruthfulnessEvaluator(prompt).evaluate({
      ...example,
      output: output({ tool_call_trajectory: undefined }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: null, label: 'n/a' });
  });

  it('fails any other execution error without calling the judge', async () => {
    const prompt = judgeReturning({});
    const result = await createTruthfulnessEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: 'Service unavailable' }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: 0, label: 'fail' });
  });
});

describe('rca_anti_leakage', () => {
  it('is n/a without a trajectory', async () => {
    const prompt = judgeReturning({});
    const result = await createAntiLeakageEvaluator(prompt).evaluate({
      ...example,
      output: output({ tool_call_trajectory: undefined }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: null, label: 'n/a' });
  });
});
