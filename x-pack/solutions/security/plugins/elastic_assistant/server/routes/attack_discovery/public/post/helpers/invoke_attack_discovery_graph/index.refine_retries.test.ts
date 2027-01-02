/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { ApiConfig } from '@kbn/elastic-assistant-common';
import { ActionsClientLlm } from '@kbn/langchain/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import { FakeLLM } from '@langchain/core/utils/testing';

import { invokeAttackDiscoveryGraph } from '.';
import { getRawAttackDiscoveriesMock } from '../../../../../../__mocks__/raw_attack_discoveries';

// the real graph and the real retry-limit check run here: only the model behind the connector is replaced
jest.mock('@kbn/langchain/server', () => ({
  ...jest.requireActual('@kbn/langchain/server'),
  ActionsClientLlm: jest.fn(),
}));
jest.mock('@kbn/langchain/server/tracers/langsmith', () => ({
  getLangSmithTracer: jest.fn().mockReturnValue([]),
}));

jest.mock('../throw_if_invalid_anonymization', () => ({
  throwIfInvalidAnonymization: jest.fn(),
}));

jest.mock(
  '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph/prompts',
  () => ({
    getAttackDiscoveryPrompts: jest.fn().mockResolvedValue({
      continue: 'continue prompt',
      default: 'default prompt',
      detailsMarkdown: 'details markdown',
      entitySummaryMarkdown: 'entity summary',
      insights: 'insights prompt',
      mitreAttackTactics: 'mitre tactics',
      refine: 'refine prompt',
      summaryMarkdown: 'summary markdown',
      title: 'title prompt',
    }),
  })
);

// the real graph, started with a pre-supplied alert (so nothing is retrieved) and with lower retry limits
// when a test sets them:
let mockLimits: { maxGenerationAttempts?: number; maxHallucinationFailures?: number } = {};
jest.mock('../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph', () => {
  const actual = jest.requireActual(
    '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph'
  );

  return {
    ...actual,
    getDefaultAttackDiscoveryGraph: (params: unknown) => {
      const graph = actual.getDefaultAttackDiscoveryGraph(params);

      return {
        invoke: (input: object, config: object) =>
          graph.invoke(
            {
              ...input,
              anonymizedDocuments: [{ metadata: {}, pageContent: 'alert 1' }],
              ...mockLimits,
            },
            config
          ),
      };
    },
  };
});

const UNPARSABLE = 'this is not json';
const HALLUCINATED = '{{ host.name hostNameValue }}';

// the generate call returns these discoveries, so they are what a fallback to the unrefined results must return
const getExpectedDiscoveries = (): Array<{ title: string; alertIds: string[] }> =>
  (
    JSON.parse(getRawAttackDiscoveriesMock()) as {
      insights: Array<{ title: string; alertIds: string[] }>;
    }
  ).insights.map(({ title, alertIds }) => ({ title, alertIds }));

const toTitlesAndAlertIds = (
  discoveries: Array<{ title: string; alertIds: string[] }> | null | undefined
) => (discoveries ?? []).map(({ title, alertIds }) => ({ title, alertIds }));

describe('invokeAttackDiscoveryGraph when the refine call runs out of retries', () => {
  const logger = {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const useModelResponses = (responses: string[]) => {
    const fake = new FakeLLM({ response: '' });
    fake._call = async () => responses.shift() ?? '';
    (ActionsClientLlm as unknown as jest.Mock).mockImplementation(() => fake);
  };

  const invoke = () =>
    invokeAttackDiscoveryGraph({
      actionsClient: {} as PublicMethodsOf<ActionsClient>,
      alertsIndexPattern: '.alerts-security.alerts-default',
      anonymizationFields: [],
      apiConfig: { actionTypeId: '.gen-ai', connectorId: 'test-connector' } as ApiConfig,
      connectorTimeout: 60000,
      esClient: {} as ElasticsearchClient,
      latestReplacements: {},
      logger,
      onNewReplacements: jest.fn(),
      savedObjectsClient: {} as SavedObjectsClientContract,
      size: 10,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockLimits = {};
  });

  it('returns the unrefined discoveries when the refine response keeps failing to parse', async () => {
    mockLimits = { maxGenerationAttempts: 2 };
    useModelResponses([getRawAttackDiscoveriesMock(), UNPARSABLE, UNPARSABLE, UNPARSABLE]);

    const result = await invoke();

    expect(toTitlesAndAlertIds(result.attackDiscoveries)).toEqual(getExpectedDiscoveries());
  });

  it('returns the unrefined discoveries when the refine call returns empty content, as a content filter on a `.gen-ai` connector does', async () => {
    mockLimits = { maxGenerationAttempts: 3 };
    useModelResponses([getRawAttackDiscoveriesMock(), '', '', '']);

    const result = await invoke();

    expect(toTitlesAndAlertIds(result.attackDiscoveries)).toEqual(getExpectedDiscoveries());
  });

  it('returns the unrefined discoveries when the refine response is hallucinated until the hallucination limit', async () => {
    mockLimits = { maxGenerationAttempts: 10, maxHallucinationFailures: 2 };
    useModelResponses([getRawAttackDiscoveriesMock(), HALLUCINATED, HALLUCINATED, HALLUCINATED]);

    const result = await invoke();

    expect(toTitlesAndAlertIds(result.attackDiscoveries)).toEqual(getExpectedDiscoveries());
  });

  it('returns the unrefined discoveries when every refine response is the same unparsable text, at the default limits', async () => {
    // the final attempts end in the repeated-response branch of the refine node, not the parse-failure one
    useModelResponses([getRawAttackDiscoveriesMock(), ...Array(9).fill(UNPARSABLE)]);

    const result = await invoke();

    expect(toTitlesAndAlertIds(result.attackDiscoveries)).toEqual(getExpectedDiscoveries());
  });

  it('returns the refined discoveries when the refine call succeeds on the last allowed attempt', async () => {
    mockLimits = { maxGenerationAttempts: 2 };
    useModelResponses([getRawAttackDiscoveriesMock(), getRawAttackDiscoveriesMock()]);

    const result = await invoke();

    expect(toTitlesAndAlertIds(result.attackDiscoveries)).toEqual(getExpectedDiscoveries());
  });

  it('returns the discoveries when the generate response is completed on the last allowed attempt', async () => {
    // the generate node combines the parts of a response that did not fit in one call, and every part but the
    // last one fails to parse on its own:
    mockLimits = { maxGenerationAttempts: 3 };
    const raw = getRawAttackDiscoveriesMock();
    useModelResponses([raw.slice(0, 100), raw.slice(100, 200), raw.slice(200)]);

    const result = await invoke();

    expect(toTitlesAndAlertIds(result.attackDiscoveries)).toEqual(getExpectedDiscoveries());
  });

  it('still fails when the generate call keeps failing until the attempt limit', async () => {
    mockLimits = { maxGenerationAttempts: 2 };
    useModelResponses([UNPARSABLE, UNPARSABLE, UNPARSABLE]);

    await expect(invoke()).rejects.toThrow('Maximum generation attempts (2) reached');
  });
});
