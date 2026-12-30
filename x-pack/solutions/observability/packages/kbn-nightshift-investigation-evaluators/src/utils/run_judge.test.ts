/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { bindApi } from '@kbn/inference-common';
import type { BoundInferenceClient, Prompt } from '@kbn/inference-common';
import { z } from '@kbn/zod/v4';
import { runConversationJudge, runJudge } from './run_judge';

const outputSchema = z.object({ grade: z.number() });
const response = { toolCalls: [{ function: { arguments: { grade: 2 } } }] };

// A client bound the way the evals plugin binds a judge's client for a scored run.
const bindJudgeClient = () => {
  const prompt = jest.fn().mockResolvedValue(response);
  const chatComplete = jest.fn().mockResolvedValue(response);
  const bindTo = {
    connectorId: 'judge-connector',
    metadata: { connectorTelemetry: { interactionId: 'scoring-exec-1' } },
  };
  const inferenceClient = {
    prompt: bindApi(prompt, bindTo),
    chatComplete: bindApi(chatComplete, bindTo),
  } as unknown as BoundInferenceClient;
  return { inferenceClient, prompt, chatComplete };
};

const expectedTelemetry = {
  pluginId: 'nightshift_online_evals',
  aggregateBy: 'nightshift',
  productSolution: 'observability',
  productFeature: 'nightshift',
  interactionId: 'scoring-exec-1',
};

describe('judge usage attribution', () => {
  it("keeps the bound interaction id alongside a prompt judge's usage tags", async () => {
    const { inferenceClient, prompt } = bindJudgeClient();

    await runJudge({
      inferenceClient,
      prompt: {} as Prompt,
      input: {},
      toolName: 'score',
      outputSchema,
    });

    expect(prompt.mock.calls[0][0].metadata.connectorTelemetry).toEqual(expectedTelemetry);
  });

  it("keeps the bound interaction id alongside a conversation judge's usage tags", async () => {
    const { inferenceClient, chatComplete } = bindJudgeClient();

    await runConversationJudge({
      inferenceClient,
      system: 'Grade the conversation.',
      messages: [],
      tool: {
        name: 'score',
        description: 'Records the grade.',
        schema: { type: 'object', properties: { grade: { type: 'number' } } },
      },
      outputSchema,
    });

    expect(chatComplete.mock.calls[0][0].metadata.connectorTelemetry).toEqual(expectedTelemetry);
  });
});
