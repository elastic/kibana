/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DefaultEvaluators, Evaluator } from '@kbn/evals';
import { rationaleCalibrationDataset } from '../datasets/rationale_calibration';
import { verdictDataset } from '../datasets/verdicts';
import {
  classifyRuleMatch,
  createCandidateRecallEvaluator,
  createCoverageEvaluators,
  createRuleMatchEvaluator,
  createVerdictEvaluator,
} from './evaluators';
import { createJudgeCalibrationEvaluator } from './judge_calibration';
import { RuleLookup } from './rule_evidence';
import type { CoverageCheckResult, CoverageExpected } from './types';

const noCoverage: CoverageExpected = {
  verdict: 'no_coverage',
  alternateRuleNames: [],
  decoyRuleNames: [],
};

const ruleMatchExpected: CoverageExpected = {
  verdict: 'covered_enabled',
  primaryRule: { ruleId: 'primary-id', name: 'Primary' },
  alternateRuleNames: ['Alternate'],
  decoyRuleNames: ['Decoy'],
};

const check: CoverageCheckResult = {
  workflowExecutionId: 'run-id',
  executionStatus: 'running',
  checkFailed: false,
  verdict: 'covered_enabled',
  ruleId: 'rule-id',
  ruleName: 'Rule from model',
};

const { input, metadata } = verdictDataset[0];
const criteria = jest.fn();
const evaluators: Pick<DefaultEvaluators, 'criteria'> = { criteria };

describe('coverage evaluators', () => {
  beforeEach(() => {
    criteria.mockReset().mockReturnValue({ evaluate: jest.fn() });
  });

  it.each([
    [{ ruleId: 'primary-id' }, 'primary'],
    [{ ruleName: ' alternate ' }, 'alternate'],
    [{ ruleName: 'Decoy' }, 'decoy'],
    [{ ruleName: 'Related rule' }, 'other'],
    [{}, 'none'],
  ])('classifies %j as %s', (rule, expected) => {
    expect(classifyRuleMatch(rule, ruleMatchExpected)).toBe(expected);
  });

  it('checks a returned ID on a no-coverage example without adding to the mean', async () => {
    const fetch = jest.fn().mockResolvedValue({ name: 'Rule in catalog' });
    const evaluator = createRuleMatchEvaluator(new RuleLookup(fetch));

    await expect(
      evaluator.evaluate({
        input,
        output: check,
        expected: noCoverage,
        metadata,
      })
    ).resolves.toMatchObject({
      score: null,
      metadata: { nameMatchesId: false },
    });

    fetch.mockReset().mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ rules: [] });
    const missing = createRuleMatchEvaluator(new RuleLookup(fetch));
    await expect(
      missing.evaluate({ input, output: check, expected: noCoverage, metadata })
    ).resolves.toMatchObject({ score: null, label: 'unknown_id' });
  });

  it('scores a rule by its resolved identity instead of the model-supplied name', async () => {
    const fetch = jest.fn().mockResolvedValue({ name: 'Decoy' });
    const evaluator = createRuleMatchEvaluator(new RuleLookup(fetch));

    await expect(
      evaluator.evaluate({
        input,
        output: { ...check, ruleName: 'Primary' },
        expected: ruleMatchExpected,
        metadata,
      })
    ).resolves.toMatchObject({
      score: 0,
      label: 'decoy',
      metadata: { nameMatchesId: false },
    });
  });

  it('preserves lookup failures even when no rule is expected', async () => {
    const fetch = jest.fn().mockRejectedValue(new Error('catalog unavailable'));
    const evaluator = createRuleMatchEvaluator(new RuleLookup(fetch));

    await expect(
      evaluator.evaluate({
        input,
        output: check,
        expected: noCoverage,
        metadata,
      })
    ).resolves.toMatchObject({ score: null, label: 'lookup_error' });
  });

  it('scores a malformed verdict but gives an infrastructure failure no score', async () => {
    const evaluator = createVerdictEvaluator();
    const malformed = { ...check, checkFailed: true, checkError: 'no verdict' };

    await expect(
      evaluator.evaluate({
        input,
        output: malformed,
        expected: noCoverage,
        metadata,
      })
    ).resolves.toMatchObject({ score: 0, label: 'check_failed' });
    await expect(
      evaluator.evaluate({
        input,
        output: { ...malformed, runError: 'poll failed' },
        expected: noCoverage,
        metadata,
      })
    ).resolves.toMatchObject({ score: null, label: 'run_error' });
  });

  it.each([
    [
      'the primary rule by id',
      [
        { ruleId: 'other-id', name: 'Other' },
        { ruleId: 'primary-id', name: 'X' },
      ],
      1,
      'found',
    ],
    ['an alternate by name', [{ ruleId: 'a-id', name: 'Alternate' }], 1, 'found'],
    ['only a decoy', [{ ruleId: 'd-id', name: 'Decoy' }], 0, 'missed'],
    ['no search step', undefined, null, 'no_search'],
  ])('scores candidate recall with %s', async (_case, candidates, score, label) => {
    await expect(
      createCandidateRecallEvaluator().evaluate({
        input,
        output: { ...check, candidates },
        expected: ruleMatchExpected,
        metadata,
      })
    ).resolves.toMatchObject({ score, label });
  });

  it('leaves candidate recall unscored for an example that expects no rule', async () => {
    await expect(
      createCandidateRecallEvaluator().evaluate({
        input,
        output: { ...check, candidates: [] },
        expected: noCoverage,
        metadata,
      })
    ).resolves.toMatchObject({ score: null, label: 'N/A' });
  });

  it('reports present token counts including zero and leaves absent counts unscored', async () => {
    const tokenEvaluators = createCoverageEvaluators({
      evaluators,
      fetch: jest.fn(),
    }).filter(({ direction }) => direction === 'minimize');
    const output = { ...check, usage: { inputTokens: 20, cachedTokens: 0, modelCalls: 3 } };
    const scores = await Promise.all(
      tokenEvaluators.map(async ({ name, evaluate }) => [
        name,
        (await evaluate({ input, output, expected: noCoverage, metadata })).score,
      ])
    );

    expect(Object.fromEntries(scores)).toEqual({
      reported_input_tokens: 20,
      reported_output_tokens: null,
      reported_cached_tokens: 0,
      model_calls: 3,
    });
  });
});

describe('judge calibration', () => {
  const { input: calibration, output: expected, metadata: notes } = rationaleCalibrationDataset[0];

  it('preserves judge and lookup failures with null scores', async () => {
    const judge: Pick<Evaluator, 'evaluate'> = {
      evaluate: jest.fn().mockRejectedValue(new Error('judge unavailable')),
    };
    criteria.mockReturnValue(judge);
    const fetch = jest.fn().mockResolvedValue({ name: 'Rule in catalog' });
    const args = {
      input: calibration,
      output: calibration.answer,
      expected,
      metadata: notes,
    };

    await expect(
      createJudgeCalibrationEvaluator({ evaluators, fetch }).evaluate(args)
    ).resolves.toMatchObject({ score: null, label: 'judge_error' });

    fetch.mockRejectedValue(new Error('lookup unavailable'));
    await expect(
      createJudgeCalibrationEvaluator({ evaluators, fetch }).evaluate(args)
    ).resolves.toMatchObject({ score: null, label: 'lookup_error' });
  });

  it('requires the judge to catch one of the expected faults', async () => {
    const faultId = 'agrees_with_verdict';
    const judge: Pick<Evaluator, 'evaluate'> = {
      evaluate: jest.fn().mockResolvedValue({
        score: 0,
        metadata: { criteria: [{ id: faultId, result: 'FAIL' }] },
      }),
    };
    criteria.mockReturnValue(judge);
    const fetch = jest.fn().mockResolvedValue({ name: 'Rule in catalog' });
    const evaluator = createJudgeCalibrationEvaluator({ evaluators, fetch });
    const args = {
      input: calibration,
      output: calibration.answer,
      metadata: notes,
    };

    await expect(
      evaluator.evaluate({
        ...args,
        expected: { judgeShouldPass: false, mustFailOneOf: [faultId] },
      })
    ).resolves.toMatchObject({ score: 1, label: 'caught_bad_answer' });

    await expect(
      evaluator.evaluate({
        ...args,
        expected: {
          judgeShouldPass: false,
          mustFailOneOf: ['rule_claims_match_rule'],
        },
      })
    ).resolves.toMatchObject({ score: 0, label: 'missed_bad_answer' });
  });
});
