/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AbortError } from 'p-retry';
import { throwError } from 'rxjs';
import type { BoundInferenceClient } from '@kbn/inference-common';
import type { ToolingLog } from '@kbn/tooling-log';
import type { EvalConnector } from '@kbn/evals';
import type { InvestigationTaskOutput } from '../investigation/types';
import { CAUSAL_STRATEGY_IDS } from '@kbn/nightshift-investigation-evaluators';
import { streamedToolCall } from '../investigation/judges/streamed_tool_call.mock';
import { createRecoveryEvaluators } from './judges';

const output: InvestigationTaskOutput = {
  case_id: 'case-1',
  query: 'An alert in this investigation has recovered at 2026-11-12T09:17:53Z.',
  structured_report: { conclusion: 'The alert closed after a restart; the failure never stopped.' },
  tool_call_trajectory: [
    {
      tool_id: 'nightshift_sandbox_bash',
      params: { command: 'curl "$URL/.alerts-*/_search"' },
      result: 'exit_code: 0 | stdout: {"hits":{"total":{"value":1}}}',
    },
    {
      tool_id: 'nightshift_sandbox_bash',
      params: { command: 'curl "$URL/.kibana-event-log-*/_search"' },
      result: 'Error: unauthorized',
    },
  ],
};
const input = { question: 'An alert fired.', prior_response: 'Hypothesis A: a bad deploy.' };

const createDeps = (judgeOutput: unknown) => {
  const prompt = jest.fn().mockImplementation(() => streamedToolCall(judgeOutput));
  return {
    prompt,
    deps: {
      inferenceClient: { prompt } as unknown as BoundInferenceClient,
      evaluationConnector: { id: 'judge', name: 'judge' } as unknown as EvalConnector,
      log: { warning: jest.fn() } as unknown as ToolingLog,
    },
  };
};

const recoveryJudge = (name: string, deps: ReturnType<typeof createDeps>['deps']) => {
  const judge = createRecoveryEvaluators(deps).find((evaluator) => evaluator.name === name);
  if (!judge) throw new Error(`Recovery evaluator ${name} is not registered`);
  return judge;
};

const evaluateWithEarlier = (evaluator: ReturnType<typeof recoveryJudge>) =>
  evaluator.evaluate({
    input: {
      ...input,
      prior_steps: [{ tool_id: 'nightshift_sandbox_bash', params: {}, result: 'Rails log lines' }],
    },
    output,
    expected: undefined,
    metadata: undefined,
  } as unknown as Parameters<typeof evaluator.evaluate>[0]);

const run = (
  evaluator: ReturnType<typeof recoveryJudge>,
  taskOutput: InvestigationTaskOutput = output
) =>
  evaluator.evaluate({
    input,
    output: taskOutput,
    expected: undefined,
    metadata: undefined,
  } as unknown as Parameters<typeof evaluator.evaluate>[0]);

describe('recovery checklist judge', () => {
  it('reads the recovery request, the earlier answer and the calls, and credits only cited calls', async () => {
    const { prompt, deps } = createDeps({
      strategies: [
        { id: 'alert_record', status: 'ran', step: 1, note: 'read it' },
        { id: 'rule_execution_trace', status: 'blocked', step: 2, note: 'denied' },
        { id: 'refire_check', status: 'ran', step: 0, note: 'made up' },
      ],
      summary: 'Read the alert, could not read the event log.',
    });

    const result = await run(recoveryJudge('causal_checklist', deps));

    const { input: judgeInput, toolChoice } = prompt.mock.calls[0][0];
    expect(toolChoice).toEqual({ function: 'score_recovery_checklist' });
    expect(judgeInput.transcript).toContain('recovered at 2026-11-12T09:17:53Z');
    expect(judgeInput.transcript).toContain('## Tool call 2');
    expect(judgeInput.earlier_answers).toContain('Hypothesis A: a bad deploy.');
    expect(result).toMatchObject({
      score: 1.5 / CAUSAL_STRATEGY_IDS.length,
      label: '1 ran / 1 blocked / 15 not run',
    });
    expect(result.explanation).toContain('Claimed without a cited tool call: refire_check');
    expect(result.metadata?.strategies).toContainEqual(
      expect.objectContaining({ id: 'rule_execution_trace', step: 2, note: 'denied' })
    );
  });

  it('scores a report that made no tool calls instead of skipping it', async () => {
    const { deps } = createDeps({ strategies: [], summary: 'No tool calls.' });

    const result = await run(recoveryJudge('causal_checklist', deps), {
      ...output,
      tool_call_trajectory: [],
    });

    expect(result.score).toBe(0);
    expect(result.label).toBe('0 ran / 0 blocked / 17 not run');
  });

  it('is n/a only when the investigation recorded no report', async () => {
    const { prompt, deps } = createDeps({ strategies: [], summary: '' });

    const result = await run(recoveryJudge('causal_checklist', deps), {
      ...output,
      structured_report: undefined,
    });

    expect(result.score).toBeNull();
    expect(prompt).not.toHaveBeenCalled();
  });
});

describe('judge failures', () => {
  it('returns n/a instead of failing the experiment when the judge call throws', async () => {
    const { prompt, deps } = createDeps({});
    // An abort skips the judge call's retry backoff.
    prompt.mockImplementation(() => throwError(() => new AbortError('model unavailable')));

    for (const evaluator of createRecoveryEvaluators(deps)) {
      const result = await run(evaluator);
      expect(result).toMatchObject({ score: null, label: 'n/a' });
    }
    expect(deps.log.warning).toHaveBeenCalledWith(expect.stringContaining('model unavailable'));
  });

  it('returns n/a when the judge output does not match its schema', async () => {
    const { deps } = createDeps({ unexpected: true });

    expect(await run(recoveryJudge('causal_checklist', deps))).toMatchObject({ score: null });
  });
});

describe('recovery root-cause evidence judge', () => {
  it("gives the judge the earlier round's tool calls as well as its answer", async () => {
    const { prompt, deps } = createDeps({
      mechanism_claim: 'none',
      mechanism_evidenced: 0,
      closure_claim: 'none',
      closure_evidenced: 0,
      unsupported_claim: false,
      reasoning: 'ok',
    });

    await evaluateWithEarlier(recoveryJudge('root_cause_evidence', deps));

    expect(prompt.mock.calls[0][0].input.earlier_context).toContain('Rails log lines');
  });

  it('snaps scores to the rubric and keeps the levels for monitoring', async () => {
    const { prompt, deps } = createDeps({
      mechanism_claim: 'a service account lacks read access',
      mechanism_evidenced: 0.8,
      closure_claim: 'none',
      closure_evidenced: 0,
      unsupported_claim: false,
      reasoning: 'ok',
    });

    const result = await run(recoveryJudge('root_cause_evidence', deps));

    expect(prompt.mock.calls[0][0].input.transcript).toContain('recovered at 2026-11-12T09:17:53Z');
    expect(result).toMatchObject({
      score: 0.5,
      label: 'supported',
      metadata: { mechanism_evidenced: 1, mechanism_level: 'evidenced', closure_level: 'none' },
    });
  });
});

describe('recovery evidence families judge', () => {
  it('does not offer the chat family, which the guardrail forbids, and counts only cited calls', async () => {
    const { prompt, deps } = createDeps({
      families: [
        { id: 'alert_documents', queried: true, step: 1 },
        { id: 'rule_event_log', queried: true, step: 2 },
        { id: 'apm_metrics', queried: true, step: 0 },
      ],
    });

    const result = await run(recoveryJudge('evidence_families', deps));

    expect(prompt.mock.calls[0][0].input.family_list).not.toContain('chat_or_incident_records');
    expect(prompt.mock.calls[0][0].input.family_list).toContain('- alert_documents:');
    expect(result).toMatchObject({ score: 2 / 8, label: '2/8 families' });
    expect(result.metadata?.families).toEqual(['alert_documents', 'rule_event_log']);
  });

  it('scores a round with no tool calls 0, without a model call', async () => {
    const { prompt, deps } = createDeps({ families: [] });

    const result = await run(recoveryJudge('evidence_families', deps), {
      ...output,
      tool_call_trajectory: [],
    });

    expect(prompt).not.toHaveBeenCalled();
    expect(result.score).toBe(0);
  });
});
