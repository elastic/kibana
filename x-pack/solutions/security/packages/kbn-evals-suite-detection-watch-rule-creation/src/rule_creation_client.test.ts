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

describe('extractDraftFromSteps', () => {
  it('returns the drafted rule', () => {
    const rule = { ...emptyRule, name: 'Sudo brute force', query: 'FROM logs-* | LIMIT 1' };

    expect(extractDraftFromSteps(draftSteps({ rule, reason: '' }))).toEqual({
      rule,
      skipped: false,
      skipReason: undefined,
    });
  });

  it('treats an empty name and query as a quality-gate refusal', () => {
    expect(
      extractDraftFromSteps(
        draftSteps({
          rule: emptyRule,
          reason: 'The data source does not exist.',
        })
      )
    ).toEqual({ rule: undefined, skipped: true, skipReason: 'The data source does not exist.' });
  });

  it('reports a refusal without a reason as skipped with no reason', () => {
    expect(extractDraftFromSteps(draftSteps({ rule: emptyRule, reason: '' }))).toEqual({
      rule: undefined,
      skipped: true,
      skipReason: undefined,
    });
  });

  it('keeps a partial draft that has a query, so evaluators can score it', () => {
    const rule = { ...emptyRule, query: 'FROM logs-* | LIMIT 1' };

    expect(extractDraftFromSteps(draftSteps({ rule }))).toEqual({
      rule,
      skipped: false,
      skipReason: undefined,
    });
  });

  it('returns neither a rule nor a skip when draft_creation produced no output', () => {
    expect(
      extractDraftFromSteps([
        { stepId: DRAFT_STEP_ID, output: null },
      ] as unknown as WorkflowStepExecutionDto[])
    ).toEqual({ rule: undefined, skipped: false, skipReason: undefined });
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

  const clientFor = (connectorId: string) => {
    const steps = [
      {
        stepId: DRAFT_STEP_ID,
        output: {
          rule: { ...emptyRule, name: 'Fodhelper', query: 'FROM logs-* | LIMIT 1' },
          rejection_code: '',
          usage: {
            connectorId,
            inputTokens: 100,
            outputTokens: 10,
            cachedTokens: 40,
            cacheWriteTokens: 20,
            llmCalls: 4,
          },
        },
      },
      { stepId: DRAFT_READY_STEP_ID, output: { ok: true } },
    ];
    const fetch = jest.fn(async (path: string) =>
      path.endsWith('/run')
        ? { workflowExecutionId: 'exec-1' }
        : { status: ExecutionStatus.COMPLETED, stepExecutions: steps, traceId: 't-1' }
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
});
