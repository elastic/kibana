/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicMethodsOf } from '@kbn/utility-types';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { ActionsClientLlm, ModelRefusalError } from '@kbn/langchain/server';
import { FakeLLM } from '@langchain/core/utils/testing';

import { invokeAttackDiscoveryGraphWithAlerts } from './invoke_graph_with_alerts';
import { getRawAttackDiscoveriesMock } from '../../__mocks__/raw_attack_discoveries';

// the real graph and the real model refusal error run here: only the model behind the connector is replaced
jest.mock('@kbn/langchain/server', () => ({
  ...jest.requireActual('@kbn/langchain/server'),
  ActionsClientLlm: jest.fn(),
}));
jest.mock('@kbn/langchain/server/tracers/langsmith', () => ({
  getLangSmithTracer: jest.fn().mockReturnValue([]),
}));

// the real graph, run with a lower generation-attempt limit when a test sets one:
let mockMaxGenerationAttempts: number | undefined;
jest.mock('.', () => {
  const actual = jest.requireActual('.');

  return {
    ...actual,
    getDefaultAttackDiscoveryGraph: (params: unknown) => {
      const graph = actual.getDefaultAttackDiscoveryGraph(params);

      return {
        invoke: (input: object, config: object) =>
          graph.invoke(
            {
              ...input,
              ...(mockMaxGenerationAttempts != null
                ? { maxGenerationAttempts: mockMaxGenerationAttempts }
                : {}),
            },
            config
          ),
      };
    },
  };
});

const prompts = {
  continue: 'continue prompt',
  default: 'default prompt',
  detailsMarkdown: 'details markdown',
  entitySummaryMarkdown: 'entity summary',
  insights: 'insights prompt',
  mitreAttackTactics: 'mitre tactics',
  refine: 'refine prompt',
  summaryMarkdown: 'summary markdown',
  title: 'title prompt',
};

describe('invokeAttackDiscoveryGraphWithAlerts when the model refuses in the refine call', () => {
  const logger = {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const refusal = () =>
    new ModelRefusalError({
      connectorId: 'test-connector',
      partialContentLength: 0,
      refusal: 'The response was stopped by the provider content filter.',
    });

  const useModelResponses = (responses: Array<string | Error>) => {
    const fake = new FakeLLM({ response: '' });
    fake._call = async () => {
      const next = responses.shift();
      if (next instanceof Error) {
        throw next;
      }
      return next ?? '';
    };
    (ActionsClientLlm as unknown as jest.Mock).mockImplementation(() => fake);
  };

  const invoke = () =>
    invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: {} as PublicMethodsOf<ActionsClient>,
      alerts: [{ metadata: {}, pageContent: 'alert 1' }],
      apiConfig: { action_type_id: '.gen-ai', connector_id: 'test-connector' },
      connectorTimeout: 60000,
      esClient: {} as ElasticsearchClient,
      logger,
      prompts,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockMaxGenerationAttempts = undefined;
  });

  it('returns the unrefined discoveries', async () => {
    useModelResponses([getRawAttackDiscoveriesMock(), refusal()]);

    const result = await invoke();

    expect(result.discoveries).not.toBeNull();
    expect(result.discoveries?.length).toBeGreaterThan(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('using the unrefined results')
    );
  });

  it('does not count the refusal as a generation attempt, so a refusal on the last allowed attempt still returns the discoveries', async () => {
    // with 2 allowed attempts, generate uses the first and the refine call refuses. The wrapper throws once
    // the attempts reach the limit after the graph finishes, so a fallback that added to the counter
    // (1 + 1 = 2) would discard the discoveries.
    mockMaxGenerationAttempts = 2;
    useModelResponses([getRawAttackDiscoveriesMock(), refusal()]);

    const result = await invoke();

    expect(result.generationAttempts).toBe(1);
    expect(result.discoveries?.length).toBeGreaterThan(0);
  });
});
