/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { invokeAttackDiscoveryGraph } from '.';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { ApiConfig } from '@kbn/elastic-assistant-common';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { InferenceClient } from '@kbn/inference-common';
import { ActionsClientLlm, InferenceClientLlm } from '@kbn/langchain/server';
import { getDefaultAttackDiscoveryGraph } from '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph';
import { getAttackDiscoveryPrompts } from '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph/prompts';
import { throwIfErrorCountsExceeded } from '../throw_if_error_counts_exceeded';
import { throwIfInvalidAnonymization } from '../throw_if_invalid_anonymization';

jest.mock('@kbn/langchain/server', () => {
  const { isModelRefusalError, throwIfModelRefusal } = jest.requireActual('@kbn/langchain/server');

  return {
    ActionsClientLlm: jest.fn(),
    InferenceClientLlm: jest.fn(),
    getLangSmithTracer: jest.fn().mockReturnValue([]),
    isModelRefusalError,
    throwIfModelRefusal,
  };
});

jest.mock('../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph', () => ({
  getDefaultAttackDiscoveryGraph: jest.fn(),
}));

jest.mock(
  '../../../../../../lib/attack_discovery/graphs/default_attack_discovery_graph/prompts',
  () => ({
    getAttackDiscoveryPrompts: jest.fn().mockResolvedValue({}),
  })
);

jest.mock('../throw_if_error_counts_exceeded', () => ({
  throwIfErrorCountsExceeded: jest.fn(),
}));

jest.mock('../throw_if_invalid_anonymization', () => ({
  throwIfInvalidAnonymization: jest.fn(),
}));

describe('invokeAttackDiscoveryGraph', () => {
  let actionsClient: PublicMethodsOf<ActionsClient>;
  let esClient: ElasticsearchClient;
  let logger: Logger;
  let savedObjectsClient: SavedObjectsClientContract;
  let mockGraphInvoke: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks keeps implementations, so a test that makes this throw would leak into the next one
    (throwIfErrorCountsExceeded as jest.Mock).mockReset();

    actionsClient = {} as PublicMethodsOf<ActionsClient>;
    esClient = {} as ElasticsearchClient;
    logger = { debug: jest.fn() } as unknown as Logger;
    savedObjectsClient = {} as SavedObjectsClientContract;

    mockGraphInvoke = jest.fn().mockResolvedValue({
      insights: [{ title: 'Test Insight' }],
      anonymizedDocuments: [{ pageContent: 'Test Doc' }],
      errors: [],
      generationAttempts: 1,
      hallucinationFailures: 0,
      maxGenerationAttempts: 3,
      maxHallucinationFailures: 3,
    });

    (getDefaultAttackDiscoveryGraph as jest.Mock).mockReturnValue({
      invoke: mockGraphInvoke,
    });
  });
  it('throws an error if inferenceClient is missing for an inference endpoint connector', async () => {
    const apiConfig: ApiConfig = {
      actionTypeId: '.inference',
      connectorId: 'my-connector',
    };

    await expect(
      invokeAttackDiscoveryGraph({
        actionsClient,
        alertsIndexPattern: 'alerts-*',
        anonymizationFields: [{ id: 'mock-id', field: '_id', allowed: true }],
        apiConfig,
        connectorTimeout: 30000,
        esClient,
        latestReplacements: {},
        logger,
        onNewReplacements: jest.fn(),
        savedObjectsClient,
        size: 10,
      })
    ).rejects.toThrow(
      'inferenceClient is required for connector "my-connector" (actionTypeId: .inference) but was not provided'
    );
  });

  it('instantiates ActionsClientLlm and invokes the graph for a legacy connector', async () => {
    const apiConfig: ApiConfig = {
      actionTypeId: '.bedrock',
      connectorId: 'legacy-connector',
    };

    const result = await invokeAttackDiscoveryGraph({
      actionsClient,
      alertsIndexPattern: 'alerts-*',
      anonymizationFields: [{ id: 'mock-id', field: '_id', allowed: true }],
      apiConfig,
      connectorTimeout: 30000,
      esClient,
      latestReplacements: {},
      logger,
      onNewReplacements: jest.fn(),
      savedObjectsClient,
      size: 10,
    });

    expect(throwIfInvalidAnonymization).toHaveBeenCalled();
    expect(ActionsClientLlm).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'legacy-connector',
        timeout: 30000,
      })
    );
    expect(InferenceClientLlm).not.toHaveBeenCalled();
    expect(getAttackDiscoveryPrompts).toHaveBeenCalled();
    expect(getDefaultAttackDiscoveryGraph).toHaveBeenCalled();
    expect(mockGraphInvoke).toHaveBeenCalled();

    expect(result).toEqual({
      anonymizedAlerts: [{ pageContent: 'Test Doc' }],
      attackDiscoveries: [{ title: 'Test Insight' }],
    });
  });

  it('instantiates InferenceClientLlm and invokes the graph for an inference connector', async () => {
    const apiConfig: ApiConfig = {
      actionTypeId: '.inference',
      connectorId: 'inference-connector',
    };
    const inferenceClient = {} as InferenceClient;

    const result = await invokeAttackDiscoveryGraph({
      actionsClient,
      alertsIndexPattern: 'alerts-*',
      anonymizationFields: [{ id: 'mock-id', field: '_id', allowed: true }],
      apiConfig,
      connectorTimeout: 30000,
      esClient,
      inferenceClient,
      latestReplacements: {},
      logger,
      onNewReplacements: jest.fn(),
      savedObjectsClient,
      size: 10,
    });

    expect(throwIfInvalidAnonymization).toHaveBeenCalled();
    expect(InferenceClientLlm).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'inference-connector',
        inferenceClient,
        timeout: 30000,
      })
    );
    expect(ActionsClientLlm).not.toHaveBeenCalled();
    expect(getAttackDiscoveryPrompts).toHaveBeenCalled();
    expect(getDefaultAttackDiscoveryGraph).toHaveBeenCalled();
    expect(mockGraphInvoke).toHaveBeenCalled();

    expect(result).toEqual({
      anonymizedAlerts: [{ pageContent: 'Test Doc' }],
      attackDiscoveries: [{ title: 'Test Insight' }],
    });
  });

  it('caps a template connector at 100 alerts and forwards the connector timeout', async () => {
    const chatComplete = jest.fn().mockResolvedValue({ content: '{}' });
    const apiConfig: ApiConfig = {
      actionTypeId: '.inference',
      connectorId: 'daybreak',
    };
    logger = {
      debug: jest.fn(),
      warn: jest.fn(),
    } as unknown as Logger;

    await invokeAttackDiscoveryGraph({
      actionsClient,
      alertsIndexPattern: 'alerts-*',
      anonymizationFields: [{ id: 'mock-id', field: '_id', allowed: true }],
      apiConfig,
      connectorTimeout: 600_000,
      esClient,
      inferenceClient: {
        chatComplete,
        getConnectorById: jest.fn().mockResolvedValue({
          metadata: { capabilities: { templates: { policy: 'required' } } },
        }),
      } as unknown as InferenceClient,
      latestReplacements: {},
      logger,
      onNewReplacements: jest.fn(),
      savedObjectsClient,
      size: 500,
    });

    expect(getDefaultAttackDiscoveryGraph).toHaveBeenCalledWith(
      expect.objectContaining({ size: 100 })
    );
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('omitting 400 of 500'));

    const completeWithTemplate = (getDefaultAttackDiscoveryGraph as jest.Mock).mock.calls[0][0]
      .completeWithTemplate as (request: { alerts: string[]; phase: string }) => Promise<string>;
    await completeWithTemplate({ alerts: ['alert'], phase: 'generate' });
    expect(chatComplete).toHaveBeenCalledWith(expect.objectContaining({ timeout: 600_000 }));
  });

  describe('throwIfErrorCountsExceeded', () => {
    const apiConfig: ApiConfig = {
      actionTypeId: '.bedrock',
      connectorId: 'legacy-connector',
    };

    const invoke = () =>
      invokeAttackDiscoveryGraph({
        actionsClient,
        alertsIndexPattern: 'alerts-*',
        anonymizationFields: [{ id: 'mock-id', field: '_id', allowed: true }],
        apiConfig,
        connectorTimeout: 30000,
        esClient,
        latestReplacements: {},
        logger,
        onNewReplacements: jest.fn(),
        savedObjectsClient,
        size: 10,
      });

    const exhaustedResult = {
      anonymizedDocuments: [{ pageContent: 'Test Doc' }],
      errors: ['parse error'],
      generationAttempts: 3,
      hallucinationFailures: 1,
      maxGenerationAttempts: 3,
      maxHallucinationFailures: 3,
    };

    it('is called with the graph result error counts when the graph returned no discoveries', async () => {
      mockGraphInvoke.mockResolvedValue({ ...exhaustedResult, insights: [] });

      await invoke();

      expect(throwIfErrorCountsExceeded).toHaveBeenCalledWith({
        errors: exhaustedResult.errors,
        generationAttempts: exhaustedResult.generationAttempts,
        hallucinationFailures: exhaustedResult.hallucinationFailures,
        logger,
        maxGenerationAttempts: exhaustedResult.maxGenerationAttempts,
        maxHallucinationFailures: exhaustedResult.maxHallucinationFailures,
      });
    });

    it('is called when the graph returned null insights', async () => {
      mockGraphInvoke.mockResolvedValue({ ...exhaustedResult, insights: null });

      await invoke();

      expect(throwIfErrorCountsExceeded).toHaveBeenCalled();
    });

    it('throws when it throws', async () => {
      mockGraphInvoke.mockResolvedValue({ ...exhaustedResult, insights: [] });
      (throwIfErrorCountsExceeded as jest.Mock).mockImplementation(() => {
        throw new Error('Error counts exceeded');
      });

      await expect(invoke()).rejects.toThrow('Error counts exceeded');
    });

    it('is not called, and the discoveries are returned, when the graph returned discoveries at the limits', async () => {
      mockGraphInvoke.mockResolvedValue({
        ...exhaustedResult,
        insights: [{ title: 'Test Insight' }],
      });
      (throwIfErrorCountsExceeded as jest.Mock).mockImplementation(() => {
        throw new Error('Error counts exceeded');
      });

      const result = await invoke();

      expect(throwIfErrorCountsExceeded).not.toHaveBeenCalled();
      expect(result.attackDiscoveries).toEqual([{ title: 'Test Insight' }]);
    });
  });

  describe('alert id aliases', () => {
    const ID_1 = '736f0b6c1f3a353d8b62c9d7e1a4f5b0c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
    const ID_2 = '758f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
    const retrieved = [
      { metadata: {}, pageContent: `@timestamp,2026-01-01\n_id,${ID_1}\nhost.name,host-1` },
      { metadata: {}, pageContent: `@timestamp,2026-01-01\n_id,${ID_2}\nhost.name,host-1` },
    ];
    const apiConfig: ApiConfig = { actionTypeId: '.bedrock', connectorId: 'legacy-connector' };

    const invoke = () =>
      invokeAttackDiscoveryGraph({
        actionsClient,
        alertsIndexPattern: 'alerts-*',
        anonymizationFields: [{ id: 'mock-id', field: '_id', allowed: true }],
        apiConfig,
        connectorTimeout: 30000,
        esClient,
        latestReplacements: {},
        logger,
        onNewReplacements: jest.fn(),
        savedObjectsClient,
        size: 10,
      });

    // the graph hands the retrieved documents to transformRetrievedDocuments, then the model
    // cites the aliases it sees in the transformed documents
    const mockGraphThatCites = (cited: string[]) => {
      mockGraphInvoke.mockImplementation(async () => {
        const { transformRetrievedDocuments } = (getDefaultAttackDiscoveryGraph as jest.Mock).mock
          .calls[0][0];
        const documents = transformRetrievedDocuments(retrieved);

        return {
          anonymizedDocuments: documents,
          insights: [{ alertIds: cited, title: 'Discovery' }],
          errors: [],
          generationAttempts: 1,
          hallucinationFailures: 0,
          maxGenerationAttempts: 3,
          maxHallucinationFailures: 3,
        };
      });
    };

    it('presents the retrieved alerts to the graph under short aliases', async () => {
      mockGraphThatCites(['A1']);

      await invoke();

      const { transformRetrievedDocuments } = (getDefaultAttackDiscoveryGraph as jest.Mock).mock
        .calls[0][0];
      expect(
        transformRetrievedDocuments(retrieved).map(
          ({ pageContent }: { pageContent: string }) => pageContent
        )
      ).toEqual([
        '@timestamp,2026-01-01\n_id,A1\nhost.name,host-1',
        '@timestamp,2026-01-01\n_id,A2\nhost.name,host-1',
      ]);
    });

    it('returns discoveries that cite the real alert ids', async () => {
      mockGraphThatCites(['A2', 'A1']);

      const { attackDiscoveries } = await invoke();

      expect(attackDiscoveries).toEqual([{ alertIds: [ID_2, ID_1], title: 'Discovery' }]);
    });

    it('returns the anonymized alerts with their real ids', async () => {
      mockGraphThatCites(['A1']);

      const { anonymizedAlerts } = await invoke();

      expect(anonymizedAlerts).toEqual(retrieved);
    });

    it('leaves an alias that was not in context as written, so validation still rejects it', async () => {
      mockGraphThatCites(['A1', 'A99']);

      const { attackDiscoveries } = await invoke();

      expect(attackDiscoveries?.[0].alertIds).toEqual([ID_1, 'A99']);
    });
  });
});
