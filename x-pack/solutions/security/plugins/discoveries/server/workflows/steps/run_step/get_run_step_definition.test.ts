/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { WorkflowExecutionAuthorizationError } from '@kbn/discoveries/impl/attack_discovery/generation/assert_authorized_to_execute_workflows';

import { RunStepInputSchema } from '../../../../common/step_types/run_step';
import { resolveConnectorDetails } from '../../helpers/resolve_connector_details';
import { resolveDefaultConnectorId } from '../../helpers/resolve_default_connector_id';

const mockIsWorkflowsEnabledForSpace = jest.fn();

jest.mock('../../../lib/is_workflows_enabled_for_space', () => ({
  isWorkflowsEnabledForSpace: (...args: unknown[]) => mockIsWorkflowsEnabledForSpace(...args),
}));

import { ATTACK_DISCOVERY_RUN_SOFT_DEADLINE_MS } from './constants';
import { getRunStepDefinition } from './get_run_step_definition';

const mockExecuteGenerationWorkflow = jest.fn();

jest.mock('@kbn/discoveries/impl/attack_discovery/generation/execute_generation_workflow', () => ({
  executeGenerationWorkflow: (...args: unknown[]) => mockExecuteGenerationWorkflow(...args),
}));

jest.mock('../../helpers/resolve_connector_details', () => ({
  resolveConnectorDetails: jest.fn(),
}));

jest.mock('../../helpers/resolve_default_connector_id', () => ({
  resolveDefaultConnectorId: jest.fn(),
}));

jest.mock('uuid', () => ({
  v4: () => 'test-execution-uuid',
}));

const mockResolveConnectorDetails = resolveConnectorDetails as jest.MockedFunction<
  typeof resolveConnectorDetails
>;

const mockResolveDefaultConnectorId = resolveDefaultConnectorId as jest.MockedFunction<
  typeof resolveDefaultConnectorId
>;

describe('getRunStepDefinition', () => {
  const mockLogger = {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const mockActionsClient = { get: jest.fn() };

  const mockUiSettingsClient = { get: jest.fn() };

  const mockGetStartServices = jest.fn().mockResolvedValue({
    coreStart: {
      elasticsearch: {
        client: {
          asScoped: jest.fn().mockReturnValue({
            asCurrentUser: {},
          }),
        },
      },
      savedObjects: {
        getScopedClient: jest.fn().mockReturnValue({}),
      },
      uiSettings: {
        asScopedToClient: jest.fn().mockReturnValue(mockUiSettingsClient),
      },
    },
    pluginsStart: {
      actions: {
        getActionsClientWithRequest: jest.fn().mockResolvedValue(mockActionsClient),
      },
      security: { authz: {} },
    },
  });

  const mockGetEventLogIndex = jest.fn().mockResolvedValue('.kibana-event-log-*');
  const mockGetEventLogger = jest.fn().mockResolvedValue({});

  const baseMockContext = {
    abortSignal: new AbortController().signal,
    contextManager: {
      getContext: jest.fn().mockReturnValue({
        execution: { id: 'workflow-run-1' },
        workflow: { id: 'workflow-1', spaceId: 'default' },
      }),
      getFakeRequest: jest.fn().mockReturnValue({
        headers: {},
      }),
      getScopedEsClient: jest.fn(),
      renderInputTemplate: jest.fn(),
    },
    logger: {
      debug: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
    },
    stepId: 'run-step-1',
    stepType: 'security.attack-discovery.run',
  };

  const syncMockContext = {
    ...baseMockContext,
    input: {
      alert_retrieval_mode: 'custom_query' as const,
      alert_retrieval_workflow_ids: [],
      connector_id: 'test-connector',
      mode: 'sync' as const,
      validation_workflow_id: '',
    },
  };

  const asyncMockContext = {
    ...baseMockContext,
    input: {
      alert_retrieval_mode: 'custom_query' as const,
      alert_retrieval_workflow_ids: [],
      connector_id: 'test-connector',
      mode: 'async' as const,
      validation_workflow_id: '',
    },
  };

  const mockSuccessOutcome = {
    alertRetrievalResult: {
      alerts: ['alert-1', 'alert-2'],
      alertsContextCount: 5,
      anonymizedAlerts: [],
      apiConfig: { action_type_id: '.gen-ai', connector_id: 'test-connector' },
      connectorName: 'Test Connector',
      replacements: { 'uuid-1': 'real-value-1', 'uuid-2': 'real-value-2' },
      workflowExecutions: [],
    },
    generationResult: {
      alertsContextCount: 5,
      attackDiscoveries: [
        {
          alert_ids: ['alert-1'],
          details_markdown: 'Details about the attack',
          entity_summary_markdown: 'Entity summary',
          mitre_attack_tactics: ['Initial Access'],
          summary_markdown: 'A summary',
          title: 'Test Discovery',
        },
      ],
      executionUuid: 'test-execution-uuid',
      replacements: { 'uuid-1': 'real-value-1', 'uuid-2': 'real-value-2' },
      workflowId: 'gen-workflow-1',
      workflowRunId: 'gen-run-1',
    },
    outcome: 'validation_succeeded' as const,
    validationResult: {
      discoveriesToPersist: [
        {
          alert_ids: ['alert-1'],
          details_markdown: 'Validated details',
          entity_summary_markdown: 'Validated entity summary',
          mitre_attack_tactics: ['Execution'],
          summary_markdown: 'A validated summary',
          title: 'Validated Discovery',
        },
      ],
      duplicatesDroppedCount: 0,
      generatedCount: 1,
      success: true,
      workflowId: 'val-workflow-1',
      workflowRunId: 'val-run-1',
    },
  };

  const handoverDiscoveries = [
    {
      alert_ids: ['alert-1'],
      details_markdown: 'Validated details',
      entity_summary_markdown: 'Validated entity summary',
      mitre_attack_tactics: ['Execution'],
      summary_markdown: 'A validated summary',
      title: 'Validated Discovery',
    },
  ];

  const getStepDefinition = () =>
    getRunStepDefinition({
      getEventLogIndex: mockGetEventLogIndex,
      getEventLogger: mockGetEventLogger,
      getStartServices: mockGetStartServices,
      logger: mockLogger,
    });

  beforeEach(() => {
    jest.clearAllMocks();

    mockIsWorkflowsEnabledForSpace.mockResolvedValue(true);

    mockResolveConnectorDetails.mockResolvedValue({
      actionTypeId: '.gen-ai',
      connectorName: 'Test Connector',
    });

    mockResolveDefaultConnectorId.mockResolvedValue('default-connector');

    mockExecuteGenerationWorkflow.mockResolvedValue(mockSuccessOutcome);
  });

  describe('step definition metadata', () => {
    it('has the correct id', () => {
      const stepDefinition = getStepDefinition();

      expect(stepDefinition.id).toBe('security.attack-discovery.run');
    });
  });

  describe('space-bounded alerts index', () => {
    it('derives the alerts index from the resolved space', async () => {
      mockGetStartServices.mockResolvedValueOnce({
        coreStart: {
          elasticsearch: {
            client: { asScoped: jest.fn().mockReturnValue({ asCurrentUser: {} }) },
          },
          savedObjects: { getScopedClient: jest.fn().mockReturnValue({}) },
          uiSettings: { asScopedToClient: jest.fn().mockReturnValue(mockUiSettingsClient) },
        },
        pluginsStart: {
          actions: {
            getActionsClientWithRequest: jest.fn().mockResolvedValue(mockActionsClient),
          },
          security: { authz: {} },
        },
      });
      baseMockContext.contextManager.getFakeRequest.mockReturnValueOnce({
        headers: {},
        spaceId: 'finance',
      });

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(asyncMockContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({ alertsIndexPattern: '.alerts-security.alerts-finance' })
      );
    });
  });

  describe('connector resolution', () => {
    it('resolves connector details when only connector_id is provided', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(syncMockContext as never);

      expect(mockResolveConnectorDetails).toHaveBeenCalledWith({
        actionsClient: mockActionsClient,
        connectorId: 'test-connector',
        inference: undefined,
        logger: mockLogger,
        request: { headers: {} },
      });
    });

    it('does not resolve a default connector when connector_id is provided', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(syncMockContext as never);

      expect(mockResolveDefaultConnectorId).not.toHaveBeenCalled();
    });

    it('resolves the default connector from the Attack Discovery feature when connector_id and feature_id are omitted', async () => {
      const contextWithoutConnectorId = {
        ...baseMockContext,
        input: {
          alert_retrieval_mode: 'custom_query' as const,
          alert_retrieval_workflow_ids: [],
          mode: 'sync' as const,
          validation_workflow_id: '',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithoutConnectorId as never);

      expect(mockResolveDefaultConnectorId).toHaveBeenCalledWith({
        featureId: 'attack_discovery',
        inference: undefined,
        logger: mockLogger,
        request: { headers: {} },
        searchInferenceEndpoints: undefined,
        uiSettingsClient: mockUiSettingsClient,
      });
    });

    it('forwards feature_id so the step can name its tier instead of an endpoint', async () => {
      const contextWithFeatureId = {
        ...baseMockContext,
        input: {
          alert_retrieval_mode: 'custom_query' as const,
          alert_retrieval_workflow_ids: [],
          feature_id: 'alertzero_frontier',
          mode: 'sync' as const,
          validation_workflow_id: '',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithFeatureId as never);

      expect(mockResolveDefaultConnectorId).toHaveBeenCalledWith(
        expect.objectContaining({ featureId: 'alertzero_frontier' })
      );
    });

    it('forwards a feature_id list in order', async () => {
      const contextWithFeatureList = {
        ...baseMockContext,
        input: {
          alert_retrieval_mode: 'custom_query' as const,
          alert_retrieval_workflow_ids: [],
          feature_id: ['alertzero_template_models', 'alertzero_frontier'],
          mode: 'sync' as const,
          validation_workflow_id: '',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithFeatureList as never);

      expect(mockResolveDefaultConnectorId).toHaveBeenCalledWith(
        expect.objectContaining({
          featureId: ['alertzero_template_models', 'alertzero_frontier'],
        })
      );
    });

    // `connector_id` stays the top of the resolution order, so a caller that names
    // an endpoint outright is never overridden by a tier.
    it('does not resolve a tier when connector_id and feature_id are both provided', async () => {
      const contextWithBoth = {
        ...syncMockContext,
        input: {
          ...syncMockContext.input,
          feature_id: 'alertzero_frontier',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithBoth as never);

      expect(mockResolveDefaultConnectorId).not.toHaveBeenCalled();
    });

    it('uses the resolved default connector id for connector details when connector_id is omitted', async () => {
      const contextWithoutConnectorId = {
        ...baseMockContext,
        input: {
          alert_retrieval_mode: 'custom_query' as const,
          alert_retrieval_workflow_ids: [],
          mode: 'sync' as const,
          validation_workflow_id: '',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithoutConnectorId as never);

      expect(mockResolveConnectorDetails).toHaveBeenCalledWith({
        actionsClient: mockActionsClient,
        connectorId: 'default-connector',
        inference: undefined,
        logger: mockLogger,
        request: { headers: {} },
      });
    });

    it('uses the resolved default connector id in the apiConfig passed to the pipeline', async () => {
      const contextWithoutConnectorId = {
        ...baseMockContext,
        input: {
          alert_retrieval_mode: 'custom_query' as const,
          alert_retrieval_workflow_ids: [],
          mode: 'sync' as const,
          validation_workflow_id: '',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithoutConnectorId as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          apiConfig: expect.objectContaining({
            connector_id: 'default-connector',
          }),
        })
      );
    });
  });

  describe('telemetry attribution', () => {
    const contextWith = (extra: Record<string, unknown>) => ({
      ...baseMockContext,
      input: {
        alert_retrieval_mode: 'custom_query' as const,
        alert_retrieval_workflow_ids: [],
        mode: 'sync' as const,
        validation_workflow_id: '',
        ...extra,
      },
    });

    it('forwards plugin_id and aggregate_by to the pipeline as telemetryMetadata', async () => {
      await getStepDefinition().handler(
        contextWith({ aggregate_by: 'rollup_parent', plugin_id: 'some_plugin' }) as never
      );

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          telemetryMetadata: { aggregateBy: 'rollup_parent', pluginId: 'some_plugin' },
        })
      );
    });

    it('passes no telemetryMetadata when neither input is set', async () => {
      await getStepDefinition().handler(contextWith({}) as never);

      expect(mockExecuteGenerationWorkflow.mock.calls[0][0]).not.toHaveProperty(
        'telemetryMetadata'
      );
    });

    it('treats an empty plugin_id as unset', async () => {
      await getStepDefinition().handler(contextWith({ aggregate_by: '', plugin_id: '' }) as never);

      expect(mockExecuteGenerationWorkflow.mock.calls[0][0]).not.toHaveProperty(
        'telemetryMetadata'
      );
    });

    it('bounds plugin_id and aggregate_by in the input schema', () => {
      const schema = RunStepInputSchema;
      const tooLong = 'x'.repeat(257);

      expect(schema.safeParse({ plugin_id: tooLong }).success).toBe(false);
      expect(schema.safeParse({ aggregate_by: tooLong }).success).toBe(false);
      expect(schema.safeParse({ aggregate_by: 'a', plugin_id: 'b' }).success).toBe(true);
    });
  });

  describe('sync mode', () => {
    it('returns discoveries without replacements', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output).toEqual({
        alerts_context_count: 5,
        attack_discoveries: handoverDiscoveries,
        discovery_count: 1,
        execution_uuid: 'test-execution-uuid',
        status: 'completed',
      });
    });

    it('returns the persist handover discoveries instead of raw generation output', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output?.attack_discoveries).toEqual(handoverDiscoveries);
    });

    it('returns an empty array when the handover is empty', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue({
        ...mockSuccessOutcome,
        validationResult: { ...mockSuccessOutcome.validationResult, discoveriesToPersist: [] },
      });

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output?.attack_discoveries).toEqual([]);
    });

    it('returns an empty array when the handover is absent', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue({
        ...mockSuccessOutcome,
        validationResult: {
          ...mockSuccessOutcome.validationResult,
          discoveriesToPersist: undefined,
        },
      });

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output?.attack_discoveries).toEqual([]);
    });

    it('returns execution_uuid from the generation result', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output?.execution_uuid).toBe('test-execution-uuid');
    });

    it('returns alerts_context_count from the retrieval result', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output?.alerts_context_count).toBe(5);
    });

    it('returns discovery_count from the validation result', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output?.discovery_count).toBe(1);
    });

    it('returns null attack_discoveries when validation fails', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue({
        outcome: 'validation_failed',
      });

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.output).toEqual({
        alerts_context_count: 0,
        attack_discoveries: null,
        discovery_count: 0,
        execution_uuid: 'test-execution-uuid',
        status: 'completed',
      });
    });
  });

  describe('sync mode has no soft deadline', () => {
    // These tests drive fake time past ATTACK_DISCOVERY_RUN_SOFT_DEADLINE_MS, so a
    // handler that still raced the pipeline against that deadline would resolve
    // early with `{ execution_uuid, status: 'pending' }` and fail all three. A delay
    // shorter than the deadline would pass either way.
    const pipelineResolvingAfter = (delayMs: number) =>
      new Promise((resolve) => setTimeout(() => resolve(mockSuccessOutcome), delayMs));

    const pastTheSoftDeadline = ATTACK_DISCOVERY_RUN_SOFT_DEADLINE_MS + 1_000;

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not resolve while the pipeline is still running past the soft deadline', async () => {
      mockExecuteGenerationWorkflow.mockReturnValue(new Promise(() => {}));
      const settled = jest.fn();

      void getStepDefinition()
        .handler(syncMockContext as never)
        .then(settled);
      await jest.advanceTimersByTimeAsync(ATTACK_DISCOVERY_RUN_SOFT_DEADLINE_MS * 2);

      expect(settled).not.toHaveBeenCalled();
    });

    it('returns the discoveries when the pipeline finishes after the soft deadline', async () => {
      mockExecuteGenerationWorkflow.mockReturnValue(pipelineResolvingAfter(pastTheSoftDeadline));

      const handled = getStepDefinition().handler(syncMockContext as never);
      await jest.advanceTimersByTimeAsync(pastTheSoftDeadline);

      expect((await handled).output?.attack_discoveries).toEqual(handoverDiscoveries);
    });

    it('reports completed when the pipeline finishes after the soft deadline', async () => {
      mockExecuteGenerationWorkflow.mockReturnValue(pipelineResolvingAfter(pastTheSoftDeadline));

      const handled = getStepDefinition().handler(syncMockContext as never);
      await jest.advanceTimersByTimeAsync(pastTheSoftDeadline);

      expect((await handled).output?.status).toBe('completed');
    });
  });

  // The discoveries dominate this step's output. A caller that reads them back
  // from the index instead can opt out, keeping the output small enough to
  // survive the engine's step-output eviction.
  describe('include_attack_discoveries', () => {
    beforeEach(() => {
      mockExecuteGenerationWorkflow.mockResolvedValue(mockSuccessOutcome);
    });

    it('returns the discoveries when the input is omitted', async () => {
      const result = await getStepDefinition().handler(syncMockContext as never);

      expect(result.output?.attack_discoveries).toEqual(handoverDiscoveries);
    });

    it('omits the key entirely when false, rather than nulling it', async () => {
      const result = await getStepDefinition().handler({
        ...syncMockContext,
        input: { ...syncMockContext.input, include_attack_discoveries: false },
      } as never);

      expect(result.output).not.toHaveProperty('attack_discoveries');
    });

    it('still returns the execution_uuid the discoveries can be queried by', async () => {
      const result = await getStepDefinition().handler({
        ...syncMockContext,
        input: { ...syncMockContext.input, include_attack_discoveries: false },
      } as never);

      expect(result.output?.execution_uuid).toBe(mockSuccessOutcome.generationResult.executionUuid);
    });

    it('still reports the discovery count when false', async () => {
      const result = await getStepDefinition().handler({
        ...syncMockContext,
        input: { ...syncMockContext.input, include_attack_discoveries: false },
      } as never);

      expect(result.output?.discovery_count).toBe(
        mockSuccessOutcome.validationResult.generatedCount
      );
    });

    it('omits the key on the validation-failed path too', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue({ outcome: 'no_alerts' });

      const result = await getStepDefinition().handler({
        ...syncMockContext,
        input: { ...syncMockContext.input, include_attack_discoveries: false },
      } as never);

      expect(result.output).not.toHaveProperty('attack_discoveries');
    });
  });

  // The engine aborts the step's signal when the step (or the enclosing parallel
  // branch) times out. Without this probe the awaited pipeline keeps making
  // inference calls after the step has already been marked failed.
  describe('cancellation', () => {
    const getShouldStopExecution = (): (() => boolean) =>
      mockExecuteGenerationWorkflow.mock.calls[0][0].shouldStopExecution;

    it('forwards a stop probe to the pipeline', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue(mockSuccessOutcome);

      await getStepDefinition().handler(syncMockContext as never);

      expect(typeof getShouldStopExecution()).toBe('function');
    });

    it('reports false while the step is running', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue(mockSuccessOutcome);

      await getStepDefinition().handler({
        ...syncMockContext,
        abortSignal: new AbortController().signal,
      } as never);

      expect(getShouldStopExecution()()).toBe(false);
    });

    it('reports true once the step is aborted', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue(mockSuccessOutcome);
      const controller = new AbortController();

      await getStepDefinition().handler({
        ...syncMockContext,
        abortSignal: controller.signal,
      } as never);
      controller.abort();

      expect(getShouldStopExecution()()).toBe(true);
    });
  });

  describe('async mode', () => {
    it('returns execution_uuid only', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(asyncMockContext as never);

      expect(result.output).toEqual({
        execution_uuid: 'test-execution-uuid',
        status: 'pending',
      });
    });

    it('returns status pending in async mode', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(asyncMockContext as never);

      expect(result.output?.status).toBe('pending');
    });

    it('does not await executeGenerationWorkflow', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(asyncMockContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalled();
    });
  });

  describe('replacements map NEVER appears in output', () => {
    it('does not include replacements in sync mode output', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      const outputJson = JSON.stringify(result.output);
      expect(outputJson).not.toContain('real-value-1');
      expect(outputJson).not.toContain('real-value-2');
      expect(outputJson).not.toContain('"replacements"');
    });

    it('does not include replacements in async mode output', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(asyncMockContext as never);

      const outputJson = JSON.stringify(result.output);
      expect(outputJson).not.toContain('real-value-1');
      expect(outputJson).not.toContain('real-value-2');
      expect(outputJson).not.toContain('"replacements"');
    });

    it('does not include replacements in validation-failed output', async () => {
      mockExecuteGenerationWorkflow.mockResolvedValue({
        outcome: 'validation_failed',
      });

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      const outputJson = JSON.stringify(result.output);
      expect(outputJson).not.toContain('"replacements"');
    });
  });

  describe('additional_context', () => {
    it('passes additional_context to workflowConfig when provided', async () => {
      const contextWithAdditionalContext = {
        ...baseMockContext,
        input: {
          ...syncMockContext.input,
          additional_context: 'Focus on lateral movement',
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithAdditionalContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({
            additional_context: 'Focus on lateral movement',
          }),
        })
      );
    });

    it('does NOT include additional_context in workflowConfig when not provided', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(syncMockContext as never);

      const callArgs = mockExecuteGenerationWorkflow.mock.calls[0][0];

      expect(callArgs.workflowConfig).not.toHaveProperty('additional_context');
    });
  });

  describe('ground_truth_gate_enabled', () => {
    it('keeps the gate and the skill on when the input is omitted', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(syncMockContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({
            ground_truth_gate_enabled: true,
            skill_enabled: true,
          }),
        })
      );
    });

    // With no deterministic source and the skill off, the config names no alert
    // source, so `validateRetrievalResults` fails the run instead of leaving it to
    // a gate that never runs (that throw is covered in its own tests).
    it('leaves no alert source for custom_only without workflows when the gate is off', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler({
        ...baseMockContext,
        input: {
          ...syncMockContext.input,
          alert_retrieval_mode: 'custom_only',
          alert_retrieval_workflow_ids: [],
          ground_truth_gate_enabled: false,
        },
      } as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({
            alert_retrieval_workflows_enabled: false,
            default_retrieval_enabled: false,
            skill_enabled: false,
          }),
        })
      );
    });

    it('turns off the gate and the skill when false', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler({
        ...baseMockContext,
        input: { ...syncMockContext.input, ground_truth_gate_enabled: false },
      } as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({
            ground_truth_gate_enabled: false,
            skill_enabled: false,
          }),
        })
      );
    });
  });

  describe('generation_source', () => {
    it('forwards the input to the workflow config', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler({
        ...baseMockContext,
        input: { ...syncMockContext.input, generation_source: 'watch_floor_ad_worker' },
      } as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({ generation_source: 'watch_floor_ad_worker' }),
        })
      );
    });

    it('leaves it out of the workflow config when omitted', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(syncMockContext as never);

      expect(mockExecuteGenerationWorkflow.mock.calls[0][0].workflowConfig).not.toHaveProperty(
        'generation_source'
      );
    });
  });

  describe('provided alerts auto-detection', () => {
    it('disables default retrieval and forwards alerts when alerts are non-empty', async () => {
      const contextWithAlerts = {
        ...baseMockContext,
        input: {
          ...syncMockContext.input,
          alert_retrieval_mode: 'custom_query' as const,
          alerts: ['alert-string-1', 'alert-string-2'],
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithAlerts as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          alerts: ['alert-string-1', 'alert-string-2'],
          workflowConfig: expect.objectContaining({
            default_retrieval_enabled: false,
          }),
        })
      );
    });

    it('passes alerts to executeGenerationWorkflow when provided', async () => {
      const contextWithAlerts = {
        ...baseMockContext,
        input: {
          ...syncMockContext.input,
          alerts: ['alert-string-1'],
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithAlerts as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          alerts: ['alert-string-1'],
        })
      );
    });

    it('does not override alert_retrieval_mode when alerts is empty', async () => {
      const contextWithEmptyAlerts = {
        ...baseMockContext,
        input: {
          ...syncMockContext.input,
          alert_retrieval_mode: 'custom_query' as const,
          alerts: [],
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithEmptyAlerts as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({
            alert_retrieval_mode: 'custom_query',
          }),
        })
      );
    });

    it('does not include alerts in executeParams when alerts is empty', async () => {
      const contextWithEmptyAlerts = {
        ...baseMockContext,
        input: {
          ...syncMockContext.input,
          alerts: [],
        },
      };

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(contextWithEmptyAlerts as never);

      const callArgs = mockExecuteGenerationWorkflow.mock.calls[0][0];

      expect(callArgs).not.toHaveProperty('alerts');
    });
  });

  describe('input defaults (workflow engine omits zod defaults)', () => {
    // The workflow engine does NOT apply the step schema's zod `.default()`
    // values to `context.input`, so defaulted fields arrive `undefined` when
    // the caller omits them. The handler must apply the defaults itself.
    const minimalInputContext = {
      ...baseMockContext,
      input: {
        connector_id: 'test-connector',
      },
    };

    it('does not return an error when alert_retrieval_workflow_ids is omitted', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(minimalInputContext as never);

      expect(result.error).toBeUndefined();
    });

    it('defaults alert_retrieval_workflow_ids to an empty array', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(minimalInputContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({ alert_retrieval_workflow_ids: [] }),
        })
      );
    });

    it('defaults alert_retrieval_mode to custom_query', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(minimalInputContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({ alert_retrieval_mode: 'custom_query' }),
        })
      );
    });

    it('defaults validation_workflow_id to an empty string', async () => {
      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(minimalInputContext as never);

      expect(mockExecuteGenerationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowConfig: expect.objectContaining({ validation_workflow_id: '' }),
        })
      );
    });

    it('defaults mode to sync when omitted', async () => {
      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(minimalInputContext as never);

      expect(result.output).toEqual({
        alerts_context_count: 5,
        attack_discoveries: handoverDiscoveries,
        discovery_count: 1,
        execution_uuid: 'test-execution-uuid',
        status: 'completed',
      });
    });
  });

  describe('per-space setting check', () => {
    it('returns an error result when isWorkflowsEnabledForSpace returns false', async () => {
      mockIsWorkflowsEnabledForSpace.mockResolvedValue(false);

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.error).toBeDefined();
    });

    it('does not call executeGenerationWorkflow when isWorkflowsEnabledForSpace returns false', async () => {
      mockIsWorkflowsEnabledForSpace.mockResolvedValue(false);

      const stepDefinition = getStepDefinition();

      await stepDefinition.handler(syncMockContext as never);

      expect(mockExecuteGenerationWorkflow).not.toHaveBeenCalled();
    });

    it('error message mentions the space setting when isWorkflowsEnabledForSpace returns false', async () => {
      mockIsWorkflowsEnabledForSpace.mockResolvedValue(false);

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.error?.message).toContain('not enabled for this space');
    });
  });

  describe('generation join id', () => {
    it('hands the pipeline the same uuid the step returns on success', async () => {
      const result = await getStepDefinition().handler(syncMockContext as never);

      const passed = mockExecuteGenerationWorkflow.mock.calls[0][0].executionUuid;
      expect(passed).toBe('test-execution-uuid');
      expect(result.output?.execution_uuid).toBe(passed);
    });

    it('still reports that uuid when the pipeline throws', async () => {
      mockExecuteGenerationWorkflow.mockRejectedValue(new Error('refused'));

      const result = await getStepDefinition().handler(syncMockContext as never);

      expect(result.error?.message).toBe('refused');
      expect(result.output?.execution_uuid).toBe(
        mockExecuteGenerationWorkflow.mock.calls[0][0].executionUuid
      );
      expect(result.output).not.toHaveProperty('status');
    });
  });

  describe('error handling', () => {
    it('returns an error when executeGenerationWorkflow throws', async () => {
      mockExecuteGenerationWorkflow.mockRejectedValue(new Error('Pipeline failed'));

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.error).toBeDefined();
      expect(result.error?.message).toBe('Pipeline failed');
    });

    it('returns an error when connector resolution fails', async () => {
      mockResolveConnectorDetails.mockRejectedValue(new Error('Connector not found'));

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.error).toBeDefined();
      expect(result.error?.message).toBe('Connector not found');
    });

    it('returns an error when the caller is unauthorized to execute workflows (backstop)', async () => {
      mockExecuteGenerationWorkflow.mockRejectedValue(
        new WorkflowExecutionAuthorizationError(['workflowsManagement:execute'])
      );

      const stepDefinition = getStepDefinition();

      const result = await stepDefinition.handler(syncMockContext as never);

      expect(result.error?.message).toContain('Unauthorized to execute Attack Discovery workflows');
    });
  });
});
