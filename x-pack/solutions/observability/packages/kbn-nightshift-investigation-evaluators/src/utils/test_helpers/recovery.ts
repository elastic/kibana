/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { BoundInferenceClient } from '@kbn/inference-common';
import type { EvidenceRound, RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';

export const round: EvidenceRound = {
  input: { message: 'An alert in this investigation has recovered.' },
  steps: [
    {
      tool_call_id: 'c1',
      tool_id: 'nightshift_sandbox_bash',
      arguments: { command: 'curl "$URL/.alerts-*/_search"' },
      result: [{ type: 'other', data: { stdout: '{"hits":{"total":{"value":1}}}' } }],
    },
    {
      tool_call_id: 'c2',
      tool_id: 'nightshift_sandbox_bash',
      arguments: { command: 'curl "$URL/.kibana-event-log-*/_search"' },
      result: [{ type: 'error', data: { message: 'unauthorized' } }],
    },
  ],
  response: { message: 'The alert closed after a restart; the failure itself never stopped.' },
};

export const createInferenceClient = (output: unknown) => {
  const prompt = jest.fn().mockResolvedValue({ toolCalls: [{ function: { arguments: output } }] });
  return { prompt, inferenceClient: { prompt } as unknown as BoundInferenceClient };
};

export const evaluate = (
  judge: RegisteredEvaluatorDefinition,
  inferenceClient?: BoundInferenceClient,
  evidence: EvidenceRound = round,
  referenceData?: Record<string, unknown>
) =>
  judge.evaluate({
    round: evidence,
    referenceData,
    inferenceClient,
    log: loggingSystemMock.createLogger(),
  });
