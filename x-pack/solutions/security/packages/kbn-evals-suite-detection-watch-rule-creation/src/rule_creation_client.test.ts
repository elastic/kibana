/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { ToolingLog } from '@kbn/tooling-log';
import { ExecutionStatus, type WorkflowStepExecutionDto } from '@kbn/workflows';
import { DRAFT_READY_STEP_ID, DRAFT_STEP_ID } from './constants';
import { ModelMismatchError } from './model_mismatch_error';
import {
  extractDraftFromSteps,
  RuleCreationClient,
  toWorkflowInputs,
} from './rule_creation_client';

const draftSteps = (output: Record<string, unknown>) =>
  [
    { stepId: DRAFT_STEP_ID, output: null },
    { stepId: DRAFT_STEP_ID, output },
  ] as unknown as WorkflowStepExecutionDto[];

const emptyRule = {
  name: '',
  description: '',
  query: '',
  language: 'esql',
  type: 'esql',
  severity: 'low',
  risk_score: 0,
  interval: '',
  from: '',
  threat: [],
  tags: [],
};

const none = { rule: undefined, skipped: false, skipReason: undefined, failure: undefined };

describe('extractDraftFromSteps', () => {
  it('returns the drafted rule', () => {
    const rule = { ...emptyRule, name: 'Sudo brute force', query: 'FROM logs-* | LIMIT 1' };

    expect(extractDraftFromSteps(draftSteps({ rule, reason: '', rejection_code: '' }))).toEqual({
      ...none,
      rule,
    });
  });

  it('treats a deliberate rejection as a skip', () => {
    expect(
      extractDraftFromSteps(
        draftSteps({ rule: emptyRule, reason: 'No index holds it.', rejection_code: 'NO_DATA' })
      )
    ).toEqual({ ...none, skipped: true, skipReason: 'No index holds it.' });
  });

  it.each([
    ['invalid model output', 'INVALID_OUTPUT', 'The drafted rule failed validation.'],
    ['an error', '', 'Failed to generate ES|QL query: boom'],
  ])('treats %s as a failure, not a skip', (_case, code, reason) => {
    expect(
      extractDraftFromSteps(draftSteps({ rule: emptyRule, reason, rejection_code: code }))
    ).toEqual({ ...none, failure: reason });
  });

  it('keeps a partial draft that has a query, so evaluators can score it', () => {
    const rule = { ...emptyRule, query: 'FROM logs-* | LIMIT 1' };

    expect(extractDraftFromSteps(draftSteps({ rule, reason: '', rejection_code: '' }))).toEqual({
      ...none,
      rule,
    });
  });

  it('returns nothing when draft_creation produced no output', () => {
    expect(
      extractDraftFromSteps([
        { stepId: DRAFT_STEP_ID, output: null },
      ] as unknown as WorkflowStepExecutionDto[])
    ).toEqual(none);
  });

  // An older workflow kept the step name, but nested the rule under structured_output.
  it('fails on output from another version of the workflow', () => {
    expect(() =>
      extractDraftFromSteps(
        draftSteps({ structured_output: { rule: emptyRule }, metadata: { usage: {} } })
      )
    ).toThrow('does not match the security.draftDetectionRule step');
  });
});

const gap = {
  technique: 'T1548.002',
  gap_description: 'fodhelper UAC bypass',
  evidence: 'Threat: ...',
  validated_esql: 'FROM logs-endpoint.events.process-* | LIMIT 1',
  data_sources: ['logs-endpoint.events.process-*'],
};

describe('toWorkflowInputs', () => {
  it("sends the gap with Hunt's attributes, as the coverage review does", () => {
    expect(toWorkflowInputs(gap, 'inv-1')).toEqual({ ...gap, investigation_id: 'inv-1' });
  });
});

describe('RuleCreationClient.run', () => {
  const SOL = '.openai-gpt-6-sol-chat_completion';
  const log = new ToolingLog();

  const clientFor = (connectorId: string | undefined) => {
    const steps = [
      {
        stepId: DRAFT_STEP_ID,
        output: {
          rule: { ...emptyRule, name: 'Fodhelper', query: 'FROM logs-* | LIMIT 1' },
          reason: '',
          rejection_code: '',
          metadata: {
            usage: {
              ...(connectorId && { connectorId }),
              inputTokens: 100,
              outputTokens: 10,
              cachedTokens: 40,
              cacheWriteTokens: 20,
              llmCalls: 4,
            },
          },
        },
      },
      { stepId: DRAFT_READY_STEP_ID, output: { ok: true } },
    ];
    return clientWith(ExecutionStatus.COMPLETED, steps);
  };

  const clientWith = (
    status: ExecutionStatus,
    steps: Array<{ stepId: string; output: unknown; error?: unknown }>
  ) => {
    const fetch = jest.fn(async (path: string) =>
      path.endsWith('/run')
        ? { workflowExecutionId: 'exec-1' }
        : { status, stepExecutions: steps, traceId: 't-1' }
    ) as unknown as HttpHandler;
    return new RuleCreationClient(fetch, log, SOL);
  };

  it('returns the model, tokens and calls of the draft', async () => {
    const result = await clientFor(SOL).run({ input: gap, pollIntervalMs: 1 });
    expect(result).toMatchObject({
      connectorId: SOL,
      draftReady: true,
      usage: {
        inputTokens: 100,
        outputTokens: 10,
        cachedTokens: 40,
        cacheWriteTokens: 20,
        modelCalls: 4,
      },
    });
  });

  it('fails when the draft ran on another model', async () => {
    await expect(
      clientFor('.anthropic-claude-4.7-opus-chat_completion').run({
        input: gap,
        pollIntervalMs: 1,
      })
    ).rejects.toThrow(ModelMismatchError);
  });

  it('fails when the draft called no model', async () => {
    await expect(clientFor(undefined).run({ input: gap, pollIntervalMs: 1 })).rejects.toThrow(
      'draft_creation called no model'
    );
  });

  it('fails when a completed run has no draft', async () => {
    const steps = [
      { stepId: DRAFT_STEP_ID, output: null },
      { stepId: DRAFT_READY_STEP_ID, output: { ok: true } },
    ];
    await expect(
      clientWith(ExecutionStatus.COMPLETED, steps).run({ input: gap, pollIntervalMs: 1 })
    ).rejects.toThrow('ended completed without a draft_creation result');
  });

  it("fails a run whose draft step failed, with the step's error", async () => {
    const steps = [
      {
        stepId: DRAFT_STEP_ID,
        output: null,
        error: { type: 'Error', message: 'model unavailable' },
      },
    ];
    await expect(
      clientWith(ExecutionStatus.FAILED, steps).run({ input: gap, pollIntervalMs: 1 })
    ).rejects.toThrow(
      'ended failed without a draft_creation result, so the run cannot be scored: model unavailable'
    );
  });
});
