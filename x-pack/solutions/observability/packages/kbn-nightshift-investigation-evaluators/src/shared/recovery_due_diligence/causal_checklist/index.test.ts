/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createInferenceClient, evaluate, round } from '../../../utils/test_helpers/recovery';
import { ALLOWED_SCORE_TAGS } from '../../../utils/score_tags';
import { recoveryCausalChecklistJudge } from '.';
import { applyCitationRule, CAUSAL_STRATEGY_IDS } from './strategies';

describe('applyCitationRule', () => {
  const ran = (id: string, step: number) => ({ id, status: 'ran' as const, step, note: '' });

  it('gives credit only to a tool-based strategy that cites a call the round made', () => {
    const { statuses, uncited } = applyCitationRule(
      [ran('alert_record', 2), ran('rule_execution_trace', 0), ran('refire_check', 9)],
      2
    );

    expect(statuses.alert_record).toBe('ran');
    expect(statuses.rule_execution_trace).toBe('not_run');
    expect(statuses.refire_check).toBe('not_run');
    expect(uncited).toEqual(['rule_execution_trace', 'refire_check']);
  });

  it('needs no citation for a strategy judged from the answer, which cannot be blocked', () => {
    const { statuses } = applyCitationRule(
      [ran('hypothesis_revision', 0), { id: 'gaps_named', status: 'blocked', step: 0, note: '' }],
      0
    );

    expect(statuses.hypothesis_revision).toBe('ran');
    expect(statuses.gaps_named).toBe('not_run');
  });
});

describe('nightshift_recovery_causal_checklist', () => {
  it('scores ran strategies as 1 and blocked ones as half, and counts a strategy the judge left out as not run', async () => {
    const { prompt, inferenceClient } = createInferenceClient({
      strategies: [
        { id: 'alert_record', status: 'ran', step: 1, note: 'read it' },
        { id: 'rule_execution_trace', status: 'blocked', step: 2, note: 'denied' },
      ],
      summary: 'Read the alert, could not read the event log.',
    });

    const { scores } = await evaluate(recoveryCausalChecklistJudge, inferenceClient);

    expect(prompt.mock.calls[0][0].toolChoice).toEqual({ function: 'score_recovery_checklist' });
    expect(prompt.mock.calls[0][0].input.transcript).toContain('## Tool call 2');
    expect(prompt.mock.calls[0][0].input.strategy_list).toContain('- alert_record:');
    expect(scores).toHaveLength(1);
    expect(scores[0]).toMatchObject({
      name: 'recovery_checklist',
      score: 1.5 / CAUSAL_STRATEGY_IDS.length,
      label: '1 ran / 1 blocked / 15 not run',
    });
    expect(scores[0].explanation).toContain('Not run: rule_definition');
  });

  it('does not count a strategy without a cited tool call, and says so', async () => {
    const { inferenceClient } = createInferenceClient({
      strategies: [
        { id: 'alert_record', status: 'ran', step: 1, note: '' },
        { id: 'rule_execution_trace', status: 'ran', step: 0, note: 'made up' },
      ],
      summary: 'Summary.',
    });

    const { scores } = await evaluate(recoveryCausalChecklistJudge, inferenceClient);

    expect(scores[0].label).toBe('1 ran / 0 blocked / 16 not run');
    expect(scores[0].explanation).toContain(
      'Claimed without a cited tool call: rule_execution_trace'
    );
    expect(scores[0].metadata?.tags).toContain('strategy:rule_execution_trace:not_run');
  });

  it('passes the earlier rounds answers to the judge, and keeps the citation out of the tags', async () => {
    const { prompt, inferenceClient } = createInferenceClient({
      strategies: [{ id: 'alert_record', status: 'ran', step: 1, note: 'customer-specific text' }],
      summary: 'Summary with customer-specific text.',
    });

    const { scores } = await evaluate(recoveryCausalChecklistJudge, inferenceClient, round, {
      earlier_rounds: [{ answer: 'Hypothesis A: a bad deploy.', tool_calls: [] }],
    });

    expect(prompt.mock.calls[0][0].input.earlier_answers).toContain('Hypothesis A: a bad deploy.');
    expect(scores[0].metadata?.strategies).toContainEqual({
      id: 'alert_record',
      status: 'ran',
      step: 1,
    });
    expect(JSON.stringify(scores[0].metadata)).not.toContain('customer');
  });

  it('tags every strategy with its status, from the fixed vocabulary only', async () => {
    const { inferenceClient } = createInferenceClient({
      strategies: [{ id: 'alert_record', status: 'ran', step: 1, note: 'customer-specific text' }],
      summary: 'Summary with customer-specific text.',
    });

    const { scores } = await evaluate(recoveryCausalChecklistJudge, inferenceClient);
    const tags = scores[0].metadata?.tags as string[];

    expect(tags).toHaveLength(CAUSAL_STRATEGY_IDS.length);
    expect(tags).toContain('strategy:alert_record:ran');
    expect(tags).toContain('strategy:refire_check:not_run');
    expect(tags.every((tag) => ALLOWED_SCORE_TAGS.has(tag))).toBe(true);
    expect(JSON.stringify(tags)).not.toContain('customer');
  });

  it('requires an inference client', async () => {
    await expect(evaluate(recoveryCausalChecklistJudge)).rejects.toThrow(
      'Inference client is required'
    );
  });
});
