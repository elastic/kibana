/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger } from '@kbn/core/server';
import type { InferenceCallbacks } from '@kbn/inference-common';
import type { ExperimentalFeatures } from '../../../../common';
import { getDraftDetectionRuleStepDefinition } from './draft_detection_rule_step';

const mockInvoke = jest.fn();
const mockGetBuildAgent = jest.fn();
jest.mock('../../../lib/detection_engine/ai_rule_creation/agent', () => ({
  getBuildAgent: (...args: unknown[]) => mockGetBuildAgent(...args),
}));

const SOL = '.openai-gpt-6-sol-chat_completion';

const setup = ({
  canEditRules = true,
  esqlEnabled = true,
  aiRuleCreationEnabled = true,
  esqlRulesDisabled = false,
} = {}) => {
  let callbacks: InferenceCallbacks | undefined;
  const getChatModel = jest.fn(async (options: { callbacks?: InferenceCallbacks }) => {
    callbacks = options.callbacks;
    return { getConnector: () => ({ connectorId: SOL }) };
  });
  const core = {
    getStartServices: async () => [
      {
        savedObjects: { getScopedClient: jest.fn() },
        uiSettings: { asScopedToClient: () => ({ get: async () => esqlEnabled }) },
      },
      {
        security: {
          authz: {
            checkPrivilegesDynamicallyWithRequest: () => async () => ({
              hasAllRequested: canEditRules,
            }),
            actions: { ui: { get: () => 'ui:rules/edit' } },
          },
        },
        inference: { getChatModel },
        alerting: { getRulesClientWithRequest: jest.fn() },
      },
    ],
  } as unknown as CoreSetup<never, never>;
  const step = getDraftDetectionRuleStepDefinition({
    core: core as never,
    logger: {} as Logger,
    experimentalFeatures: { aiRuleCreationEnabled, esqlRulesDisabled } as ExperimentalFeatures,
  });
  mockGetBuildAgent.mockResolvedValue({ invoke: mockInvoke });
  const run = () =>
    step.handler({
      input: {
        user_query: 'Detect fodhelper UAC bypass',
        context: 'Hunt named logs-endpoint.events.process-*',
        feature_id: 'alertzero_frontier',
        plugin_id: 'alertzero_rule_creation',
        combine_metadata: true,
      },
      contextManager: { getFakeRequest: () => ({}), getScopedEsClient: () => ({}) },
      abortSignal: new AbortController().signal,
    } as never);
  return { run, getChatModel, complete: () => callbacks?.complete };
};

describe('draft detection rule step', () => {
  beforeEach(() => jest.clearAllMocks());

  it('drafts the rule, passing the hint and counting every model call', async () => {
    const { run, getChatModel, complete } = setup();
    mockInvoke.mockImplementation(async () => {
      const [handler] = complete() as Array<(event: object) => void>;
      handler({ tokens: { prompt: 100, completion: 10, thinking: 5, cached: 60, cacheWrite: 30 } });
      handler({ tokens: { prompt: 50, completion: 4, total: 54 } });
      return {
        rule: { name: 'Fodhelper', description: 'd', query: 'FROM logs-*', severity: 'high' },
        errors: [],
      };
    });

    const { output } = (await run()) as { output: Record<string, unknown> };

    expect(getChatModel).toHaveBeenCalledWith(
      expect.objectContaining({
        featureId: 'alertzero_frontier',
        chatModelOptions: {
          telemetryMetadata: { pluginId: 'alertzero_rule_creation', aggregateBy: undefined },
        },
      })
    );
    expect(mockGetBuildAgent).toHaveBeenCalledWith(
      expect.objectContaining({ connectorId: SOL, combineMetadata: true })
    );
    expect(mockInvoke).toHaveBeenCalledWith(
      {
        userQuery: 'Detect fodhelper UAC bypass',
        context: 'Hunt named logs-endpoint.events.process-*',
      },
      expect.anything()
    );
    expect(output).toEqual({
      rule: expect.objectContaining({ name: 'Fodhelper', query: 'FROM logs-*', severity: 'high' }),
      rejection_code: '',
      reason: '',
      metadata: {
        usage: {
          connectorId: SOL,
          inputTokens: 150,
          outputTokens: 19,
          cachedTokens: 60,
          cacheWriteTokens: 30,
          llmCalls: 2,
        },
      },
    });
  });

  // The workflow engine sums `metadata.usage` of every step into the execution's token usage.
  it('reports the tokens of a rejected draft where the workflow engine reads them', async () => {
    const { run, complete } = setup();
    mockInvoke.mockImplementation(async () => {
      const [handler] = complete() as Array<(event: object) => void>;
      handler({ tokens: { prompt: 100, completion: 20, total: 120 } });
      return {
        rule: {},
        errors: [],
        rejectionReason: { code: 'NO_DATA', message: 'no index' },
      };
    });

    const { output } = (await run()) as { output: { metadata: { usage: object } } };

    expect(output.metadata.usage).toMatchObject({
      connectorId: SOL,
      inputTokens: 100,
      outputTokens: 20,
      llmCalls: 1,
    });
  });

  // The graph's message repeats the request, and with it Hunt's evidence.
  it('returns the rejection code and a fixed reason when the graph rejects', async () => {
    const { run } = setup();
    mockInvoke.mockResolvedValue({
      rule: {},
      errors: [],
      rejectionReason: { code: 'NO_DATA', message: 'no index' },
      rejectionMessage: 'No relevant data found in your indices for "Detect fodhelper UAC bypass"',
    });

    const { output } = (await run()) as { output: Record<string, unknown> };

    expect(output).toMatchObject({
      rule: { name: '', query: '' },
      rejection_code: 'NO_DATA',
      reason: 'No index holds the data this rule needs.',
    });
  });

  it.each([
    ['AI rule creation is off', { aiRuleCreationEnabled: false }],
    ['ES|QL is off', { esqlEnabled: false }],
    ['the user cannot edit rules', { canEditRules: false }],
    ['ES|QL rules are disabled', { esqlRulesDisabled: true }],
  ])('drafts nothing and calls no model when %s', async (_, options) => {
    const { run, getChatModel } = setup(options);

    const { output } = (await run()) as { output: { reason: string } };

    expect(output.reason).not.toBe('');
    expect(getChatModel).not.toHaveBeenCalled();
  });
});
