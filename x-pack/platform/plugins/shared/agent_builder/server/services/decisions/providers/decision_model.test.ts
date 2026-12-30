/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { AGENT_BUILDER_DECISION_INFERENCE_FEATURE_ID } from '@kbn/agent-builder-common/constants';
import type { DecisionQuestion } from '@kbn/inference-common';
import { createInferenceProviderError, createInferenceRequestError } from '@kbn/inference-common';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import { DecisionModelProvider } from './decision_model';
import { DecisionProviderUnavailableError, isDecisionProviderUnavailableError } from './types';

const shouldRespond: DecisionQuestion = {
  type: 'predicate',
  instructions: 'Should the agent respond?',
};

const topic: DecisionQuestion = {
  type: 'choice',
  instructions: 'Pick one',
  choices: { a: 'A', b: 'B' },
};

const input = 'hello';

const setup = ({ picked = ['my-decision'] }: { picked?: string[] } = {}) => {
  const decide = jest.fn();
  const request = httpServerMock.createKibanaRequest();
  const getClient = jest.fn().mockReturnValue({ decide });
  const inference = { getClient } as unknown as InferenceServerStart;

  const getForFeature = jest.fn().mockResolvedValue({
    endpoints: picked.map((connectorId) => ({ connectorId })),
    warnings: [],
    soEntryFound: picked.length > 0,
  });
  const searchInferenceEndpoints = {
    endpoints: { getForFeature },
  } as unknown as SearchInferenceEndpointsPluginStart;

  const provider = new DecisionModelProvider({
    inference,
    searchInferenceEndpoints,
    timeoutMs: 1000,
    unavailableTtlMs: 0,
  });

  const run = (questions: DecisionQuestion[] = [shouldRespond]) =>
    provider.decide({ request, input, questions });

  return { run, provider, decide, getClient, request, getForFeature };
};

describe('DecisionModelProvider', () => {
  it('asks the model picked in the Decision models section, as the requesting user', async () => {
    const { run, decide, getClient, request, getForFeature } = setup();

    decide.mockResolvedValue({ answers: [{ type: 'predicate', probability: 0.94 }] });

    const result = await run();

    expect(getForFeature).toHaveBeenCalledWith(
      AGENT_BUILDER_DECISION_INFERENCE_FEATURE_ID,
      request,
      {
        onlyReturnConfigured: true,
      }
    );
    expect(getClient).toHaveBeenCalledWith({ request });
    expect(decide).toHaveBeenCalledWith({
      input,
      inferenceId: 'my-decision',
      questions: [shouldRespond],
      abortSignal: expect.any(AbortSignal),
    });
    expect(result).toEqual({
      inferenceId: 'my-decision',
      answers: [{ type: 'predicate', probability: 0.94 }],
    });
  });

  it('uses the first model when several are picked', async () => {
    const { run, decide } = setup({ picked: ['.jev-1.13-decision', '.other-decision'] });

    decide.mockResolvedValue({ answers: [{ type: 'predicate', probability: 0.6 }] });

    const result = await run();

    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ inferenceId: '.jev-1.13-decision' })
    );
    expect(result.inferenceId).toBe('.jev-1.13-decision');
  });

  it('asks several questions in one call and keeps their order', async () => {
    const { run, decide } = setup();
    const answers = [
      { type: 'predicate', probability: 0.6 },
      { type: 'choice', choice: 'a', confidence: 0.8, probabilities: { a: 0.8, b: 0.2 } },
    ];

    decide.mockResolvedValue({ answers });

    const result = await run([shouldRespond, topic]);

    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ questions: [shouldRespond, topic] })
    );
    expect(result).toEqual({ inferenceId: 'my-decision', answers });
  });

  it('is unavailable when no model is picked, and looks again on the next call', async () => {
    const { run, provider, decide, getForFeature } = setup({ picked: [] });

    await expect(run()).rejects.toBeInstanceOf(DecisionProviderUnavailableError);
    expect(decide).not.toHaveBeenCalled();
    expect(provider.isAvailable()).toBe(true);

    getForFeature.mockResolvedValue({
      endpoints: [{ connectorId: 'my-decision' }],
      warnings: [],
      soEntryFound: true,
    });
    decide.mockResolvedValue({ answers: [{ type: 'predicate', probability: 0.7 }] });

    await expect(run()).resolves.toEqual(expect.objectContaining({ inferenceId: 'my-decision' }));
  });

  it('is unavailable when decide() reports the endpoint does not exist', async () => {
    const { run, decide } = setup({ picked: ['missing'] });

    decide.mockRejectedValue(createInferenceRequestError('Inference endpoint not found', 404));

    await expect(run()).rejects.toBeInstanceOf(DecisionProviderUnavailableError);
  });

  it('rethrows other errors as retryable failures', async () => {
    const { run, provider, decide } = setup();

    decide.mockRejectedValue(createInferenceProviderError('overloaded', { status: 503 }));

    const error = await run().catch((thrown) => thrown);

    expect(error.message).toBe('overloaded');
    expect(isDecisionProviderUnavailableError(error)).toBe(false);
    expect(provider.isAvailable()).toBe(true);
  });
});
