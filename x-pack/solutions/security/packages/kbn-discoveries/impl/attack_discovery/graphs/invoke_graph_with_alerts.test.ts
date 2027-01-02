/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document } from '@langchain/core/documents';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { InferenceClient } from '@kbn/inference-common';
import { withActiveInferenceSpan } from '@kbn/inference-tracing';
import { invokeAttackDiscoveryGraphWithAlerts } from './invoke_graph_with_alerts';
import { ActionsClientLlm } from '@kbn/langchain/server';
import { getLangSmithTracer } from '@kbn/langchain/server/tracers/langsmith';
import { getDefaultAttackDiscoveryGraph } from '.';
import { throwIfErrorCountsExceeded } from './throw_if_error_counts_exceeded';
import { resolveAttackDiscoveryTemplateCompletion } from './template_completion';

const mockSetAttributes = jest.fn();
let mockSpan: { setAttributes: jest.Mock } | undefined;

jest.mock('@kbn/inference-tracing', () => ({
  ElasticGenAIAttributes: { InferenceSpanKind: 'elastic.inference.span.kind' },
  withActiveInferenceSpan: jest.fn(
    (_name: string, _opts: unknown, cb: (span: unknown) => unknown) => cb(mockSpan)
  ),
}));
jest.mock('@kbn/langchain/server');
jest.mock('@kbn/langchain/server/tracers/langsmith');
jest.mock('.', () => ({
  ...jest.requireActual('.'),
  getDefaultAttackDiscoveryGraph: jest.fn(),
}));
jest.mock('./throw_if_error_counts_exceeded');
jest.mock('./template_completion', () => {
  const actual = jest.requireActual('./template_completion');
  return {
    ...actual,
    resolveAttackDiscoveryTemplateCompletion: jest.fn(
      actual.resolveAttackDiscoveryTemplateCompletion
    ),
  };
});

describe('invokeAttackDiscoveryGraphWithAlerts', () => {
  const mockActionsClient = {} as PublicMethodsOf<ActionsClient>;
  const mockEsClient = {} as ElasticsearchClient;
  const mockLogger = {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const mockPrompts = {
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

  const mockAlerts = [
    { metadata: {}, pageContent: 'alert 1' },
    { metadata: {}, pageContent: 'alert 2' },
  ];

  const mockGraphInvoke = jest.fn();
  const mockGraph = {
    invoke: mockGraphInvoke,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSpan = undefined;
    (getDefaultAttackDiscoveryGraph as jest.Mock).mockReturnValue(mockGraph);
    (getLangSmithTracer as jest.Mock).mockReturnValue([]);
  });

  it('creates LLM with correct configuration', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
        model: 'gpt-4',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(ActionsClientLlm).toHaveBeenCalledWith({
      actionsClient: mockActionsClient,
      connectorId: 'test-connector',
      inferenceClient: undefined,
      isInferenceEndpoint: false,
      llmType: 'gen-ai',
      logger: mockLogger,
      model: 'gpt-4',
      temperature: 0,
      timeout: 60000,
      traceOptions: {
        projectName: undefined,
        tracers: [],
      },
    });
  });

  it('passes caller-provided telemetryMetadata to the LLM so its calls are attributed', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
      telemetryMetadata: { pluginId: 'some_plugin', aggregateBy: 'some_parent' },
    });

    expect(ActionsClientLlm).toHaveBeenCalledWith(
      expect.objectContaining({
        telemetryMetadata: { pluginId: 'some_plugin', aggregateBy: 'some_parent' },
      })
    );
  });

  it('passes caller-provided telemetryMetadata to the template completion resolver', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.inference',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
      telemetryMetadata: { pluginId: 'some_plugin', aggregateBy: 'some_parent' },
    });

    expect(resolveAttackDiscoveryTemplateCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        telemetryMetadata: { pluginId: 'some_plugin', aggregateBy: 'some_parent' },
      })
    );
  });

  it('does not invent telemetryMetadata when the caller provides none', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    const [constructorArgs] = (ActionsClientLlm as unknown as jest.Mock).mock.calls.at(-1) ?? [];
    expect(constructorArgs.telemetryMetadata).toBeUndefined();
  });

  it('strips leading dot from action_type_id for llmType', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.bedrock',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(ActionsClientLlm).toHaveBeenCalledWith(
      expect.objectContaining({
        llmType: 'bedrock',
      })
    );
  });

  it('uses action_type_id as-is when no leading dot', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: 'custom',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(ActionsClientLlm).toHaveBeenCalledWith(
      expect.objectContaining({
        llmType: 'custom',
      })
    );
  });

  it('creates graph with correct parameters', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    const replacements = { key1: 'value1' };

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
      replacements,
      size: 20,
    });

    expect(getDefaultAttackDiscoveryGraph).toHaveBeenCalledWith({
      alertsIndexPattern: undefined,
      anonymizationFields: [],
      end: undefined,
      esClient: mockEsClient,
      filter: undefined,
      llm: expect.any(Object),
      logger: mockLogger,
      onNewReplacements: expect.any(Function),
      prompts: mockPrompts,
      replacements,
      size: 20,
      start: undefined,
    });
  });

  it('invokes graph with pre-retrieved alerts', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [{ title: 'Test Discovery' }],
      replacements: { key1: 'value1' },
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
        model: 'gpt-4',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(mockGraphInvoke).toHaveBeenCalledWith(
      {
        anonymizedDocuments: mockAlerts,
        replacements: {},
      },
      {
        callbacks: [],
        runName: 'Attack discovery',
        tags: ['attack-discovery', 'gen-ai', 'gpt-4'],
      }
    );
  });

  it('returns discoveries and replacements', async () => {
    const mockDiscoveries = [{ title: 'Discovery 1' }, { title: 'Discovery 2' }];
    const mockReplacements = { key1: 'value1', key2: 'value2' };

    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      generationAttempts: 2,
      hallucinationFailures: 1,
      insights: mockDiscoveries,
      replacements: mockReplacements,
    });

    const result = await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(result).toEqual({
      alertsContextCount: 2,
      discoveries: mockDiscoveries,
      generationAttempts: 2,
      hallucinationFailures: 1,
      replacements: mockReplacements,
    });
  });

  describe('alert id aliases', () => {
    const ID_1 = '736f0b6c1f3a353d8b62c9d7e1a4f5b0c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
    const ID_2 = '758f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
    const alertsWithIds = [
      { metadata: {}, pageContent: `@timestamp,2026-01-01\n_id,${ID_1}\nhost.name,host-1` },
      { metadata: {}, pageContent: `@timestamp,2026-01-01\n_id,${ID_2}\nhost.name,host-1` },
    ];

    const invoke = () =>
      invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        alerts: alertsWithIds,
        apiConfig: { action_type_id: '.gen-ai', connector_id: 'test-connector' },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

    it('presents the alerts to the graph under short aliases instead of the real ids', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: alertsWithIds,
        insights: [],
        replacements: {},
      });

      await invoke();

      const [graphInput] = mockGraphInvoke.mock.calls[0];
      expect(graphInput.anonymizedDocuments.map((doc: Document) => doc.pageContent)).toEqual([
        '@timestamp,2026-01-01\n_id,A1\nhost.name,host-1',
        '@timestamp,2026-01-01\n_id,A2\nhost.name,host-1',
      ]);
    });

    it('returns discoveries that cite the real alert ids', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: alertsWithIds,
        insights: [{ alertIds: ['A2', 'A1'], title: 'Discovery 1' }],
        replacements: {},
      });

      const { discoveries } = await invoke();

      expect(discoveries).toEqual([{ alertIds: [ID_2, ID_1], title: 'Discovery 1' }]);
    });

    it('leaves an alias that was not in context as written, so validation still rejects it', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: alertsWithIds,
        insights: [{ alertIds: ['A1', 'A99'], title: 'Discovery 1' }],
        replacements: {},
      });

      const { discoveries } = await invoke();

      expect(discoveries?.[0].alertIds).toEqual([ID_1, 'A99']);
    });

    it('returns null discoveries as null', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: alertsWithIds,
        insights: null,
        replacements: {},
      });

      const { discoveries } = await invoke();

      expect(discoveries).toBeNull();
    });
  });

  it('records the graph result counters on the root span', async () => {
    mockSpan = { setAttributes: mockSetAttributes };
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      errors: ['parse error'],
      generationAttempts: 3,
      generations: ['g1', 'g2'],
      hallucinationFailures: 1,
      insights: [],
      maxGenerationAttempts: 10,
      maxHallucinationFailures: 5,
      refinements: ['r1'],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(withActiveInferenceSpan).toHaveBeenCalledWith(
      'attack_discovery.graph',
      expect.anything(),
      expect.any(Function)
    );
    expect(mockSetAttributes).toHaveBeenCalledWith({
      'attack_discovery.errors_count': 1,
      'attack_discovery.generation_attempts': 3,
      'attack_discovery.generations_count': 2,
      'attack_discovery.hallucination_failures': 1,
      'attack_discovery.max_generation_attempts': 10,
      'attack_discovery.max_hallucination_failures': 5,
      'attack_discovery.refinements_count': 1,
    });
  });

  it('caps a template connector at 100 alerts and logs the omitted count', async () => {
    const alerts = Array.from({ length: 120 }, (_, index) => ({
      metadata: {},
      pageContent: `alert ${index}`,
    }));
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: alerts.slice(0, 100),
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts,
      apiConfig: {
        action_type_id: '.inference',
        connector_id: 'daybreak',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      inferenceClient: {
        chatComplete: jest.fn(),
        getConnectorById: jest.fn().mockResolvedValue({
          metadata: { capabilities: { templates: { policy: 'required' } } },
        }),
      } as unknown as InferenceClient,
      logger: mockLogger,
      prompts: mockPrompts,
      size: 500,
    });

    expect(getDefaultAttackDiscoveryGraph).toHaveBeenCalledWith(
      expect.objectContaining({ size: 100 })
    );
    expect(mockGraphInvoke.mock.calls[0][0].anonymizedDocuments).toHaveLength(100);
    expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('omitting 20 of 120'));
  });

  it('uses default size of 10 when not provided', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(getDefaultAttackDiscoveryGraph).toHaveBeenCalledWith(
      expect.objectContaining({
        size: 10,
      })
    );
  });

  it('configures LangSmith tracer when project is provided', async () => {
    const mockTracer = [{ name: 'langsmith' }];
    (getLangSmithTracer as jest.Mock).mockReturnValue(mockTracer);

    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      langSmithApiKey: 'test-api-key',
      langSmithProject: 'test-project',
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(getLangSmithTracer).toHaveBeenCalledWith({
      apiKey: 'test-api-key',
      logger: mockLogger,
      projectName: 'test-project',
    });

    expect(mockGraphInvoke).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        callbacks: mockTracer,
      })
    );
  });

  it('logs debug messages', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [{ title: 'Test' }],
      replacements: {},
    });

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
    });

    expect(mockLogger.debug).toHaveBeenCalledWith(expect.any(Function));
  });

  describe('throwIfErrorCountsExceeded', () => {
    it('calls throwIfErrorCountsExceeded with graph result error counts after invoke', async () => {
      const graphResult = {
        anonymizedDocuments: mockAlerts,
        errors: ['parse error'],
        generationAttempts: 3,
        hallucinationFailures: 1,
        insights: [],
        maxGenerationAttempts: 10,
        maxHallucinationFailures: 5,
        replacements: {},
      };
      mockGraphInvoke.mockResolvedValue(graphResult);

      await invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        alerts: mockAlerts,
        apiConfig: {
          action_type_id: '.gen-ai',
          connector_id: 'test-connector',
        },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

      expect(throwIfErrorCountsExceeded).toHaveBeenCalledWith({
        errors: graphResult.errors,
        generationAttempts: graphResult.generationAttempts,
        hallucinationFailures: graphResult.hallucinationFailures,
        logger: mockLogger,
        maxGenerationAttempts: graphResult.maxGenerationAttempts,
        maxHallucinationFailures: graphResult.maxHallucinationFailures,
      });
    });

    it('calls throwIfErrorCountsExceeded when the graph returned null insights', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        errors: ['parse error'],
        generationAttempts: 10,
        hallucinationFailures: 0,
        insights: null,
        maxGenerationAttempts: 10,
        maxHallucinationFailures: 5,
        replacements: {},
      });

      await invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        alerts: mockAlerts,
        apiConfig: {
          action_type_id: '.gen-ai',
          connector_id: 'test-connector',
        },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

      expect(throwIfErrorCountsExceeded).toHaveBeenCalledTimes(1);
    });

    it('does not call throwIfErrorCountsExceeded, and returns the discoveries, when the graph returned discoveries at the limits', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        errors: ['parse error'],
        generationAttempts: 10,
        hallucinationFailures: 5,
        insights: [{ title: 'Test Insight', alertIds: [] }],
        maxGenerationAttempts: 10,
        maxHallucinationFailures: 5,
        replacements: {},
      });

      const result = await invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        alerts: mockAlerts,
        apiConfig: {
          action_type_id: '.gen-ai',
          connector_id: 'test-connector',
        },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

      expect(throwIfErrorCountsExceeded).not.toHaveBeenCalled();
      expect(result.discoveries).toEqual([{ title: 'Test Insight', alertIds: [] }]);
      expect(result.generationAttempts).toBe(10); // <-- the real count is still reported
    });

    it('propagates errors thrown by throwIfErrorCountsExceeded', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        errors: [],
        generationAttempts: 10,
        hallucinationFailures: 0,
        insights: [],
        maxGenerationAttempts: 10,
        maxHallucinationFailures: 5,
        replacements: {},
      });
      (throwIfErrorCountsExceeded as jest.Mock).mockImplementationOnce(() => {
        throw new Error('Maximum generation attempts (10) reached.');
      });

      await expect(
        invokeAttackDiscoveryGraphWithAlerts({
          actionsClient: mockActionsClient,
          alerts: mockAlerts,
          apiConfig: {
            action_type_id: '.gen-ai',
            connector_id: 'test-connector',
          },
          connectorTimeout: 60000,
          esClient: mockEsClient,
          logger: mockLogger,
          prompts: mockPrompts,
        })
      ).rejects.toThrow('Maximum generation attempts (10) reached.');
    });

    it('throws only the summary line inside the root span, gives the caller the full error, and records the counters first', async () => {
      mockSpan = { setAttributes: mockSetAttributes };
      const limitError = new Error(
        'Maximum generation attempts (10) reached.\nmodel error with alert content,\nanother model error'
      );
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        errors: [],
        generationAttempts: 10,
        generations: [],
        hallucinationFailures: 0,
        insights: [],
        maxGenerationAttempts: 10,
        maxHallucinationFailures: 5,
        refinements: [],
        replacements: {},
      });
      (throwIfErrorCountsExceeded as jest.Mock).mockImplementationOnce(() => {
        throw limitError;
      });
      let callbackOutcome: Promise<unknown> | undefined;
      (withActiveInferenceSpan as jest.Mock).mockImplementationOnce(
        (_name: string, _opts: unknown, cb: (span: unknown) => Promise<unknown>) => {
          callbackOutcome = cb(mockSpan);
          return callbackOutcome;
        }
      );

      await expect(
        invokeAttackDiscoveryGraphWithAlerts({
          actionsClient: mockActionsClient,
          alerts: mockAlerts,
          apiConfig: {
            action_type_id: '.gen-ai',
            connector_id: 'test-connector',
          },
          connectorTimeout: 60000,
          esClient: mockEsClient,
          logger: mockLogger,
          prompts: mockPrompts,
        })
      ).rejects.toBe(limitError);

      await expect(callbackOutcome).rejects.toMatchObject({
        message: 'Maximum generation attempts (10) reached.',
      });
      expect(mockSetAttributes).toHaveBeenCalledWith(
        expect.objectContaining({ 'attack_discovery.generation_attempts': 10 })
      );
    });
  });

  describe('additionalContext', () => {
    it('overrides the prompt with additional context appended when additionalContext is provided', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        insights: [],
        replacements: {},
      });

      await invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        additionalContext: 'Focus on lateral movement techniques',
        alerts: mockAlerts,
        apiConfig: {
          action_type_id: '.gen-ai',
          connector_id: 'test-connector',
        },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

      expect(mockGraphInvoke).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: `${mockPrompts.default}\n\nAdditional context:\nFocus on lateral movement techniques`,
        }),
        expect.any(Object)
      );
    });

    it('does NOT override the prompt when additionalContext is undefined', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        insights: [],
        replacements: {},
      });

      await invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        alerts: mockAlerts,
        apiConfig: {
          action_type_id: '.gen-ai',
          connector_id: 'test-connector',
        },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

      const invokeArgs = mockGraphInvoke.mock.calls[0][0];

      expect(invokeArgs).not.toHaveProperty('prompt');
    });

    it('does NOT override the prompt when additionalContext is an empty string', async () => {
      mockGraphInvoke.mockResolvedValue({
        anonymizedDocuments: mockAlerts,
        insights: [],
        replacements: {},
      });

      await invokeAttackDiscoveryGraphWithAlerts({
        actionsClient: mockActionsClient,
        additionalContext: '',
        alerts: mockAlerts,
        apiConfig: {
          action_type_id: '.gen-ai',
          connector_id: 'test-connector',
        },
        connectorTimeout: 60000,
        esClient: mockEsClient,
        logger: mockLogger,
        prompts: mockPrompts,
      });

      const invokeArgs = mockGraphInvoke.mock.calls[0][0];

      expect(invokeArgs).not.toHaveProperty('prompt');
    });
  });

  it('updates replacements via onNewReplacements callback', async () => {
    mockGraphInvoke.mockResolvedValue({
      anonymizedDocuments: mockAlerts,
      insights: [],
      replacements: {},
    });

    const initialReplacements = { key1: 'value1' };

    await invokeAttackDiscoveryGraphWithAlerts({
      actionsClient: mockActionsClient,
      alerts: mockAlerts,
      apiConfig: {
        action_type_id: '.gen-ai',
        connector_id: 'test-connector',
      },
      connectorTimeout: 60000,
      esClient: mockEsClient,
      logger: mockLogger,
      prompts: mockPrompts,
      replacements: initialReplacements,
    });

    const graphCall = (getDefaultAttackDiscoveryGraph as jest.Mock).mock.calls[0][0];
    const onNewReplacements = graphCall.onNewReplacements;

    onNewReplacements({ key2: 'value2' });

    expect(initialReplacements).toEqual({ key1: 'value1', key2: 'value2' });
  });
});
