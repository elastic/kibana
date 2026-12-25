/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/server';
import { analyticsServiceMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflowExecution, EsWorkflowStepExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows/spec/schema';
import { WorkflowExecutionTelemetryEventTypes } from './events/workflows_execution/types';
import { WorkflowExecutionTelemetryClient } from './workflow_execution_telemetry_client';

describe('WorkflowExecutionTelemetryClient', () => {
  let telemetry: jest.Mocked<AnalyticsServiceSetup>;
  let logger: MockedLogger;
  let client: WorkflowExecutionTelemetryClient;

  beforeEach(() => {
    telemetry = analyticsServiceMock.createAnalyticsServiceSetup();
    logger = loggerMock.create();
    client = new WorkflowExecutionTelemetryClient(telemetry, logger);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const createMockWorkflowExecution = (
    overrides?: Partial<EsWorkflowExecution>
  ): EsWorkflowExecution => {
    return {
      id: 'test-execution-id',
      workflowId: 'test-workflow-id',
      spaceId: 'default',
      isTestRun: false,
      status: ExecutionStatus.COMPLETED,
      context: {},
      workflowDefinition: {
        steps: [],
      } as Partial<WorkflowYaml> as WorkflowYaml,
      yaml: '',
      scopeStack: [],
      createdAt: '2024-01-01T00:00:00.000Z',
      error: null,
      createdBy: 'user',
      startedAt: '2024-01-01T00:00:00.000Z',
      finishedAt: '2024-01-01T00:01:00.000Z',
      cancelRequested: false,
      duration: 60000,
      triggeredBy: 'manual',
      ...overrides,
    };
  };

  const createMockStepExecution = (
    overrides?: Partial<EsWorkflowStepExecution>
  ): EsWorkflowStepExecution => {
    return {
      id: 'test-step-execution-id',
      stepId: 'test-step-id',
      stepType: 'slack.postMessage',
      spaceId: 'default',
      scopeStack: [],
      workflowRunId: 'test-execution-id',
      workflowId: 'test-workflow-id',
      status: ExecutionStatus.COMPLETED,
      startedAt: '2024-01-01T00:00:00.000Z',
      finishedAt: '2024-01-01T00:00:30.000Z',
      executionTimeMs: 30000,
      topologicalIndex: 0,
      globalExecutionIndex: 0,
      stepExecutionIndex: 0,
      ...overrides,
    };
  };

  /** Every composition and lineage field; a top-level execution reports none of them. */
  const ALL_LINEAGE_FIELDS = [
    'compositionDepth',
    'executionChain',
    'parentWorkflowId',
    'parentWorkflowInvocation',
  ];
  const reportedFieldsAmong = (eventData: object, fields: readonly string[]): string[] =>
    Object.keys(eventData).filter((key) => fields.includes(key));

  describe('reportWorkflowExecutionCompleted', () => {
    it('should report workflow execution completed event with all metadata', () => {
      const workflowExecution = createMockWorkflowExecution({
        workflowDefinition: {
          steps: [
            {
              name: 'step1',
              type: 'slack.postMessage',
              'connector-id': 'connector-1',
              with: { message: 'test' },
            },
            {
              name: 'step2',
              type: 'http.post',
              'connector-id': 'connector-2',
              with: { url: 'https://example.com' },
            },
          ],
          triggers: [{ type: 'scheduled', with: { every: '1h' } }],
          settings: {
            timeout: '5m',
            concurrency: { max: 10 },
            'on-failure': { continue: true },
          },
        } as unknown as WorkflowYaml,
      });

      const stepExecutions = [
        createMockStepExecution({
          stepId: 'step1',
          status: ExecutionStatus.COMPLETED,
          startedAt: '2024-01-01T00:00:01.000Z', // 1 second after workflow started
          finishedAt: '2024-01-01T00:00:05.000Z', // 4 seconds duration
          executionTimeMs: 4000,
          stepType: 'slack.postMessage',
        }),
        createMockStepExecution({
          stepId: 'step2',
          status: ExecutionStatus.COMPLETED,
          startedAt: '2024-01-01T00:00:02.000Z', // 2 seconds after workflow started
          finishedAt: '2024-01-01T00:00:08.000Z', // 6 seconds duration
          executionTimeMs: 6000,
          stepType: 'http.post',
        }),
      ];

      const workflowExecutionWithQueueMetrics = {
        ...workflowExecution,
        queueMetrics: {
          scheduledAt: '2024-01-01T00:00:00.000Z',
          runAt: '2024-01-01T00:00:00.000Z',
          startedAt: '2024-01-01T00:00:00.500Z',
          queueDelayMs: 500,
          scheduleDelayMs: 500,
        },
      };

      client.reportWorkflowExecutionCompleted({
        workflowExecution: workflowExecutionWithQueueMetrics,
        stepExecutions,
      });

      expect(telemetry.reportEvent).toHaveBeenCalledTimes(1);
      const [eventType, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventType).toBe(WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCompleted);
      expect(eventData).toMatchObject({
        workflowExecutionId: 'test-execution-id',
        workflowId: 'test-workflow-id',
        spaceId: 'default',
        triggerType: 'manual',
        isTestRun: false,
        isManaged: false,
        stepCount: 2,
        stepTypes: expect.arrayContaining(['slack.postMessage', 'http.post']),
        connectorTypes: expect.arrayContaining(['slack', 'http']),
        hasScheduledTriggers: true,
        hasAlertTriggers: false,
        hasTimeout: true,
        hasConcurrency: true,
        hasOnFailure: true,
        executedStepCount: 2,
        successfulStepCount: 2,
        failedStepCount: 0,
        skippedStepCount: 0,
        timeToFirstStep: 1000, // 1 second difference
        queueDelayMs: 500,
        timedOut: false,
        timeoutMs: 300000, // 5 minutes in ms
        stepDurations: [
          {
            stepId: 'step1',
            stepType: 'slack.postMessage',
            duration: 4000, // 4 seconds (from 00:00:01 to 00:00:05)
          },
          {
            stepId: 'step2',
            stepType: 'http.post',
            duration: 6000, // 6 seconds (from 00:00:02 to 00:00:08)
          },
        ],
      });
    });

    it('should include alert rule ID when triggered by alert', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'alert',
        context: {
          event: {
            type: 'alert',
            rule: {
              id: 'alert-rule-123',
            },
          },
        },
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'alert',
        ruleId: 'alert-rule-123',
      });
    });

    it('should calculate timeout exceeded when workflow timed out', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.TIMED_OUT,
        workflowDefinition: {
          steps: [],
          settings: {
            timeout: '1m', // 60 seconds
          },
        } as unknown as WorkflowYaml,
        startedAt: '2024-01-01T00:00:00.000Z',
        finishedAt: '2024-01-01T00:01:30.000Z', // 90 seconds later
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        timedOut: true,
        timeoutMs: 60000, // 1 minute
        timeoutExceededByMs: 30000, // 30 seconds over
      });
    });

    it('should handle missing queue metrics gracefully', () => {
      const workflowExecution = createMockWorkflowExecution();

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('queueDelayMs');
    });

    it('should include token usage totals when execution usage is present', () => {
      const workflowExecution = createMockWorkflowExecution({
        usage: {
          inputTokens: 100,
          outputTokens: 40,
          cachedTokens: 25,
          totalTokens: 140,
        },
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        inputTokensUsed: 100,
        outputTokensUsed: 40,
        cachedTokensUsed: 25,
        totalTokensUsed: 140,
      });
    });

    it('should omit token usage totals when execution usage is absent', () => {
      const workflowExecution = createMockWorkflowExecution();

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('inputTokensUsed');
      expect(eventData).not.toHaveProperty('outputTokensUsed');
      expect(eventData).not.toHaveProperty('cachedTokensUsed');
      expect(eventData).not.toHaveProperty('totalTokensUsed');
    });

    it('should include the per-step usage breakdown when stepUsage is present', () => {
      const workflowExecution = createMockWorkflowExecution({
        stepUsage: [
          {
            stepId: 'run_investigator_agent',
            connectorId: '.openai-gpt-5.2',
            inputTokens: 100,
            outputTokens: 40,
            totalTokens: 140,
          },
          {
            stepId: 'run_judge_agent',
            connectorId: '.anthropic-claude-4.6-sonnet',
            inputTokens: 200,
            outputTokens: 60,
            cachedTokens: 30,
            totalTokens: 260,
          },
        ],
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        aiStepsUsage: [
          {
            stepId: 'run_investigator_agent',
            connectorId: '.openai-gpt-5.2',
            inputTokens: 100,
            outputTokens: 40,
            cachedTokens: 0,
            totalTokens: 140,
          },
          {
            stepId: 'run_judge_agent',
            connectorId: '.anthropic-claude-4.6-sonnet',
            inputTokens: 200,
            outputTokens: 60,
            cachedTokens: 30,
            totalTokens: 260,
          },
        ],
      });
    });

    it('should omit the per-step usage breakdown when stepUsage is absent', () => {
      const workflowExecution = createMockWorkflowExecution();

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('aiStepsUsage');
    });

    it('should omit composition fields for top-level executions', () => {
      const workflowExecution = createMockWorkflowExecution({ triggeredBy: 'manual' });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('compositionDepth');
      expect(eventData).not.toHaveProperty('parentWorkflowId');
      expect(eventData).not.toHaveProperty('parentWorkflowInvocation');
    });

    it('should include compositionDepth and parentWorkflowId for sub-workflow executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'workflow-step',
        context: {
          parentDepth: 0,
          parentWorkflowId: 'parent-wf-id',
          parentWorkflowInvocation: 'sync',
        },
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'workflow-step',
        compositionDepth: 1,
        parentWorkflowId: 'parent-wf-id',
        parentWorkflowInvocation: 'sync',
      });
    });

    it('should report no lineage fields for top-level executions', () => {
      const workflowExecution = createMockWorkflowExecution({ triggeredBy: 'manual' });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(reportedFieldsAmong(eventData, ALL_LINEAGE_FIELDS)).toEqual([]);
    });

    it('should include executionChain, and no flat lineage ids, for sub-workflow executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'workflow-step',
        context: {
          executionChain: [
            { executionId: 'root-exec-id', invocation: 'async', workflowId: 'root-wf-id' },
            { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
          ],
          parentDepth: 1,
          parentWorkflowExecutionId: 'parent-exec-id',
          parentWorkflowId: 'parent-wf-id',
          parentWorkflowInvocation: 'sync',
        },
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        executionChain: [
          { executionId: 'root-exec-id', invocation: 'async', workflowId: 'root-wf-id' },
          { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
        ],
        parentWorkflowId: 'parent-wf-id',
      });
    });

    it('should omit executionChain for a sub-workflow execution without a stored chain', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'workflow-step',
        context: {
          parentDepth: 1,
          parentWorkflowExecutionId: 'parent-exec-id',
          parentWorkflowId: 'parent-wf-id',
        },
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({ compositionDepth: 2, parentWorkflowId: 'parent-wf-id' });
      expect(eventData).not.toHaveProperty('executionChain');
    });

    it('should normalize event-driven trigger id to triggerType event and eventTriggerId', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'cases.caseCreated',
        startedAt: '2024-01-01T00:00:01.000Z',
        context: {
          event: { eventChainDepth: 1 },
          metadata: {
            eventDispatchTimestamp: '2024-01-01T00:00:00.000Z',
          },
        },
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'event',
        eventTriggerId: 'cases.caseCreated',
        eventChainDepth: 1,
        emitToStartMs: 1000,
      });
    });

    it('should default to manual when triggeredBy is undefined', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: undefined,
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'manual',
      });
      expect(eventData).not.toHaveProperty('eventTriggerId');
    });

    it('should default to manual for custom provenance strings without event evidence', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'attack-discovery-pipeline',
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'manual',
      });
      expect(eventData).not.toHaveProperty('eventTriggerId');
    });

    it('should include managed workflow execution fields when present', () => {
      const workflowExecution = createMockWorkflowExecution({
        isTestRun: true,
        managed: true,
        managedBy: 'workflowsExtensionsExample',
        originManagedWorkflowId: 'system-example-greeting',
        managedVersion: 3,
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        isTestRun: true,
        isManaged: true,
        managedBy: 'workflowsExtensionsExample',
        originManagedWorkflowId: 'system-example-greeting',
        managedVersion: 3,
      });
    });

    it('should include the template origin when the workflow was created from a template', () => {
      const workflowExecution = createMockWorkflowExecution({
        templateSlug: 'triage-alerts',
        templateVersion: '1.2.0',
        templateOrigin: 'catalog',
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        templateSlug: 'triage-alerts',
        templateVersion: '1.2.0',
        templateOrigin: 'catalog',
      });
    });

    it('should omit the template origin for workflows not created from a template', () => {
      client.reportWorkflowExecutionCompleted({
        workflowExecution: createMockWorkflowExecution({ templateSlug: null }),
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('templateSlug');
      expect(eventData).not.toHaveProperty('templateVersion');
      expect(eventData).not.toHaveProperty('templateOrigin');
    });
  });

  describe('reportWorkflowExecutionFailed', () => {
    it('should report workflow execution failed event with error details', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.FAILED,
        error: {
          message: 'Workflow failed',
          type: 'ExecutionError',
        },
        workflowDefinition: {
          steps: [
            {
              name: 'step1',
              type: 'slack.postMessage',
              'connector-id': 'connector-1',
              with: { message: 'test' },
            },
          ],
        } as unknown as WorkflowYaml,
      });

      const stepExecutions = [
        createMockStepExecution({
          stepId: 'step1',
          status: ExecutionStatus.COMPLETED,
          startedAt: '2024-01-01T00:00:01.000Z',
          finishedAt: '2024-01-01T00:00:05.000Z',
          stepType: 'slack.postMessage',
        }),
        createMockStepExecution({
          stepId: 'step2',
          status: ExecutionStatus.FAILED,
          stepType: 'http.post',
          startedAt: '2024-01-01T00:00:06.000Z',
          finishedAt: '2024-01-01T00:00:10.000Z',
        }),
      ];

      const workflowExecutionWithQueueMetrics = {
        ...workflowExecution,
        queueMetrics: {
          scheduledAt: '2024-01-01T00:00:00.000Z',
          runAt: '2024-01-01T00:00:00.000Z',
          startedAt: '2024-01-01T00:00:00.200Z',
          queueDelayMs: 200,
          scheduleDelayMs: 200,
        },
      };

      client.reportWorkflowExecutionFailed({
        workflowExecution: workflowExecutionWithQueueMetrics,
        stepExecutions,
      });

      expect(telemetry.reportEvent).toHaveBeenCalledTimes(1);
      const [eventType, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventType).toBe(WorkflowExecutionTelemetryEventTypes.WorkflowExecutionFailed);
      expect(eventData).toMatchObject({
        workflowExecutionId: 'test-execution-id',
        errorMessage: 'Workflow failed',
        errorType: 'ExecutionError',
        failedStepId: 'step2',
        failedStepType: 'http.post',
        executedStepCount: 2,
        successfulStepCount: 1,
        errorHandled: true,
        queueDelayMs: 200,
        timedOut: false,
      });
    });

    it('should include timeout information when workflow timed out', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.TIMED_OUT,
        workflowDefinition: {
          steps: [],
          settings: {
            timeout: '30s',
          },
        } as unknown as WorkflowYaml,
        startedAt: '2024-01-01T00:00:00.000Z',
        finishedAt: '2024-01-01T00:01:00.000Z', // 60 seconds later
      });

      client.reportWorkflowExecutionFailed({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        timedOut: true,
        timeoutMs: 30000, // 30 seconds
        timeoutExceededByMs: 30000, // 30 seconds over
      });
    });

    it('should include composition fields for failed sub-workflow executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.FAILED,
        triggeredBy: 'workflow-step',
        context: {
          parentDepth: 1,
          parentWorkflowId: 'parent-wf-id',
          parentWorkflowInvocation: 'async',
        },
        error: {
          message: 'Child failed',
          type: 'ExecutionError',
        },
      });

      client.reportWorkflowExecutionFailed({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'workflow-step',
        compositionDepth: 2,
        parentWorkflowId: 'parent-wf-id',
        parentWorkflowInvocation: 'async',
        errorMessage: 'Child failed',
      });
    });

    it('should report no lineage fields for failed top-level executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.FAILED,
        triggeredBy: 'scheduled',
        error: {
          message: 'Workflow failed',
          type: 'ExecutionError',
        },
      });

      client.reportWorkflowExecutionFailed({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(reportedFieldsAmong(eventData, ALL_LINEAGE_FIELDS)).toEqual([]);
    });

    it('should include executionChain, and no flat lineage ids, for failed sub-workflow executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.FAILED,
        triggeredBy: 'workflow-step',
        context: {
          executionChain: [
            { executionId: 'root-exec-id', invocation: 'async', workflowId: 'root-wf-id' },
            { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
          ],
          parentDepth: 1,
          parentWorkflowExecutionId: 'parent-exec-id',
          parentWorkflowId: 'parent-wf-id',
        },
        error: {
          message: 'Child failed',
          type: 'ExecutionError',
        },
      });

      client.reportWorkflowExecutionFailed({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        executionChain: [
          { executionId: 'root-exec-id', invocation: 'async', workflowId: 'root-wf-id' },
          { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
        ],
        parentWorkflowId: 'parent-wf-id',
      });
    });

    it('should include token usage totals when failed execution usage is present', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.FAILED,
        error: {
          message: 'Workflow failed',
          type: 'ExecutionError',
        },
        usage: {
          inputTokens: 300,
          outputTokens: 120,
          cachedTokens: 80,
          totalTokens: 420,
        },
      });

      client.reportWorkflowExecutionFailed({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        inputTokensUsed: 300,
        outputTokensUsed: 120,
        cachedTokensUsed: 80,
        totalTokensUsed: 420,
      });
    });

    it('should omit token usage totals when failed execution usage is absent', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.FAILED,
        error: {
          message: 'Workflow failed',
          type: 'ExecutionError',
        },
      });

      client.reportWorkflowExecutionFailed({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('inputTokensUsed');
      expect(eventData).not.toHaveProperty('outputTokensUsed');
      expect(eventData).not.toHaveProperty('cachedTokensUsed');
      expect(eventData).not.toHaveProperty('totalTokensUsed');
    });
  });

  describe('reportWorkflowExecutionTaskPerformance', () => {
    it('reports flattened Step IO metrics for a task and omits unbounded limits', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.WAITING,
      });

      client.reportWorkflowExecutionTaskPerformance({
        workflowExecution,
        taskType: 'run',
        metrics: {
          writes: 10,
          reads: 4,
          liveHits: 2,
          cacheHits: 1,
          hitRate: 0.75,
          esFetches: 3,
          esFetchCalls: 2,
          esFetchTotalMs: 12.4,
          esFetchMaxMs: 8.2,
          esFetchAverageMs: 6.2,
          rehydrationTotalMs: 15.6,
          cacheEvictions: 1,
          admitRejected: 0,
          largestPayloadBytes: 4096,
          cachePeakBytes: 8192,
          cachePeakEntries: 2,
          livePeakBytes: 1024,
          livePeakEntries: 1,
          residentPeakBytes: 8192,
          residentPeakEntries: 2,
          limits: { maxCacheBytes: 10 * 1024 * 1024, maxAdmitBytes: Infinity },
        },
      });

      expect(telemetry.reportEvent).toHaveBeenCalledTimes(1);
      const [eventType, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventType).toBe(WorkflowExecutionTelemetryEventTypes.WorkflowExecutionTaskPerformance);
      expect(eventData).toMatchObject({
        workflowExecutionId: 'test-execution-id',
        workflowId: 'test-workflow-id',
        spaceId: 'default',
        isTestRun: false,
        taskType: 'run',
        executionStatus: ExecutionStatus.WAITING,
        writes: 10,
        reads: 4,
        hitRate: 0.75,
        esFetchTotalMs: 12,
        esFetchMaxMs: 8,
        esFetchAverageMs: 6.2,
        rehydrationTotalMs: 16,
        limitMaxCacheBytes: 10 * 1024 * 1024,
      });
      expect(eventData).not.toHaveProperty('limitMaxAdmitBytes');
    });

    it('reports isTestRun false when the execution document omits it', () => {
      const workflowExecution = createMockWorkflowExecution();
      delete workflowExecution.isTestRun;

      client.reportWorkflowExecutionTaskPerformance({
        workflowExecution,
        taskType: 'run',
        metrics: {
          writes: 1,
          reads: 0,
          liveHits: 0,
          cacheHits: 0,
          hitRate: 0,
          esFetches: 0,
          esFetchCalls: 0,
          esFetchTotalMs: 0,
          esFetchMaxMs: 0,
          esFetchAverageMs: 0,
          rehydrationTotalMs: 0,
          cacheEvictions: 0,
          admitRejected: 0,
          largestPayloadBytes: 0,
          cachePeakBytes: 0,
          cachePeakEntries: 0,
          livePeakBytes: 0,
          livePeakEntries: 0,
          residentPeakBytes: 0,
          residentPeakEntries: 0,
          limits: { maxCacheBytes: Infinity, maxAdmitBytes: Infinity },
        },
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({ isTestRun: false });
    });
  });

  describe('reportEventDrivenExecutionSuppressed', () => {
    it('should report suppression with event trigger fields', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'cases.updated',
        status: ExecutionStatus.SKIPPED,
        context: {
          event: {
            timestamp: '2025-01-01T00:00:00.000Z',
            spaceId: 'default',
            eventChainDepth: 2,
          },
        },
      });

      client.reportEventDrivenExecutionSuppressed({
        workflowExecution,
        logTriggerEventsEnabled: true,
      });

      expect(telemetry.reportEvent).toHaveBeenCalledTimes(1);
      const [eventType, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventType).toBe(WorkflowExecutionTelemetryEventTypes.EventDrivenExecutionSuppressed);
      expect(eventData).toMatchObject({
        workflowExecutionId: 'test-execution-id',
        workflowId: 'test-workflow-id',
        spaceId: 'default',
        triggerType: 'event',
        eventTriggerId: 'cases.updated',
        eventChainDepth: 2,
        isTestRun: false,
        isManaged: false,
        runAs: 'user',
        logTriggerEventsEnabled: true,
      });
    });

    it('should omit sub-workflow composition fields from event-driven suppression telemetry', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'cases.updated',
        status: ExecutionStatus.SKIPPED,
        context: {
          event: { timestamp: '2025-01-01T00:00:00.000Z', spaceId: 'default' },
          parentDepth: 0,
          parentWorkflowId: 'parent-wf-id',
          parentWorkflowInvocation: 'sync',
        },
      });

      client.reportEventDrivenExecutionSuppressed({
        workflowExecution,
        logTriggerEventsEnabled: false,
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('compositionDepth');
      expect(eventData).not.toHaveProperty('parentWorkflowId');
      expect(eventData).not.toHaveProperty('parentWorkflowInvocation');
    });

    it('should omit executionChain and the flat lineage ids from event-driven suppression telemetry', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'cases.updated',
        status: ExecutionStatus.SKIPPED,
        context: {
          event: { timestamp: '2025-01-01T00:00:00.000Z', spaceId: 'default' },
          executionChain: [
            { executionId: 'root-exec-id', invocation: 'sync', workflowId: 'root-wf-id' },
          ],
          parentWorkflowExecutionId: 'parent-exec-id',
        },
      });

      client.reportEventDrivenExecutionSuppressed({
        workflowExecution,
        logTriggerEventsEnabled: false,
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).not.toHaveProperty('executionChain');
    });

    it('should include managed workflow execution fields when present', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'cases.updated',
        status: ExecutionStatus.SKIPPED,
        context: {
          event: { timestamp: '2025-01-01T00:00:00.000Z', spaceId: 'default' },
          metadata: { eventTriggerId: 'cases.updated' },
        },
        managed: true,
        managedBy: 'workflowsExtensionsExample',
        originManagedWorkflowId: 'system-example-greeting',
        managedVersion: 3,
      });

      client.reportEventDrivenExecutionSuppressed({
        workflowExecution,
        logTriggerEventsEnabled: true,
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        isManaged: true,
        managedBy: 'workflowsExtensionsExample',
        originManagedWorkflowId: 'system-example-greeting',
        managedVersion: 3,
      });
    });

    it('should include the template origin when present', () => {
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'cases.updated',
        status: ExecutionStatus.SKIPPED,
        context: {
          event: { timestamp: '2025-01-01T00:00:00.000Z', spaceId: 'default' },
          metadata: { eventTriggerId: 'cases.updated' },
        },
        templateSlug: 'custom',
        templateOrigin: 'import',
      });

      client.reportEventDrivenExecutionSuppressed({
        workflowExecution,
        logTriggerEventsEnabled: true,
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({ templateSlug: 'custom', templateOrigin: 'import' });
      expect(eventData).not.toHaveProperty('templateVersion');
    });
  });

  describe('reportWorkflowExecutionCancelled', () => {
    it('should report workflow execution cancelled event', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.CANCELLED,
        cancellationReason: 'User cancelled',
        cancelledAt: '2024-01-01T00:00:30.000Z',
      });

      const stepExecutions = [
        createMockStepExecution({ stepId: 'step1', status: ExecutionStatus.COMPLETED }),
      ];

      const workflowExecutionWithQueueMetrics = {
        ...workflowExecution,
        queueMetrics: {
          scheduledAt: '2024-01-01T00:00:00.000Z',
          runAt: '2024-01-01T00:00:00.000Z',
          startedAt: '2024-01-01T00:00:00.100Z',
          queueDelayMs: 100,
          scheduleDelayMs: 100,
        },
      };

      client.reportWorkflowExecutionCancelled({
        workflowExecution: workflowExecutionWithQueueMetrics,
        stepExecutions,
      });

      expect(telemetry.reportEvent).toHaveBeenCalledTimes(1);
      const [eventType, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventType).toBe(WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCancelled);
      expect(eventData).toMatchObject({
        workflowExecutionId: 'test-execution-id',
        cancellationReason: 'User cancelled',
        executedStepCount: 1,
        successfulStepCount: 1,
        queueDelayMs: 100,
        timedOut: false,
      });
    });

    it('should include composition fields for cancelled sub-workflow executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.CANCELLED,
        triggeredBy: 'workflow-step',
        context: {
          parentDepth: 0,
          parentWorkflowId: 'parent-wf-id',
          parentWorkflowInvocation: 'sync',
        },
        cancellationReason: 'Parent cancelled',
        cancelledAt: '2024-01-01T00:00:30.000Z',
      });

      client.reportWorkflowExecutionCancelled({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        triggerType: 'workflow-step',
        compositionDepth: 1,
        parentWorkflowId: 'parent-wf-id',
        parentWorkflowInvocation: 'sync',
        cancellationReason: 'Parent cancelled',
      });
    });

    it('should report no lineage fields for cancelled top-level executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.CANCELLED,
        triggeredBy: 'manual',
        cancellationReason: 'User cancelled',
        cancelledAt: '2024-01-01T00:00:30.000Z',
      });

      client.reportWorkflowExecutionCancelled({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(reportedFieldsAmong(eventData, ALL_LINEAGE_FIELDS)).toEqual([]);
    });

    it('should include executionChain, and no flat lineage ids, for cancelled sub-workflow executions', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.CANCELLED,
        triggeredBy: 'workflow-step',
        context: {
          executionChain: [
            { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
          ],
          parentDepth: 0,
          parentWorkflowExecutionId: 'parent-exec-id',
          parentWorkflowId: 'parent-wf-id',
        },
        cancellationReason: 'Parent cancelled',
        cancelledAt: '2024-01-01T00:00:30.000Z',
      });

      client.reportWorkflowExecutionCancelled({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        executionChain: [
          { executionId: 'parent-exec-id', invocation: 'sync', workflowId: 'parent-wf-id' },
        ],
        compositionDepth: 1,
        parentWorkflowId: 'parent-wf-id',
      });
    });
  });

  describe('execution metadata extraction', () => {
    it('should extract execution metadata correctly', () => {
      const workflowExecution = createMockWorkflowExecution({
        workflowDefinition: {
          steps: [
            {
              name: 'step1',
              type: 'slack.postMessage',
              'connector-id': 'connector-1',
              with: { message: 'test' },
            },
          ],
        } as unknown as WorkflowYaml,
      });

      const stepExecutions = [
        createMockStepExecution({
          stepId: 'step1',
          stepType: 'slack.postMessage',
          status: ExecutionStatus.COMPLETED,
          scopeStack: [{ stepId: 'step1', nestedScopes: [] }],
        }),
        createMockStepExecution({
          stepId: 'step1', // Same step ID (retry or loop)
          stepType: 'slack.postMessage',
          status: ExecutionStatus.COMPLETED,
          stepExecutionIndex: 1,
          scopeStack: [
            { stepId: 'step1', nestedScopes: [] },
            { stepId: 'foreach', nestedScopes: [] },
          ],
        }),
      ];

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions,
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        executedStepCount: 2,
        successfulStepCount: 2,
        executedConnectorTypes: ['slack'],
        maxExecutionDepth: 2,
        hasRetries: true, // Same step ID executed twice
        uniqueStepIdsExecuted: 1,
      });
    });

    it('should report runAs user without runAsInherited for an execution with no service account', () => {
      client.reportWorkflowExecutionCompleted({
        workflowExecution: createMockWorkflowExecution(),
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({ runAs: 'user' });
      expect(eventData).not.toHaveProperty('runAsInherited');
    });

    it("should report runAs service_account for an execution bound by the workflow's own settings.run_as", () => {
      client.reportWorkflowExecutionFailed({
        workflowExecution: createMockWorkflowExecution({
          status: ExecutionStatus.FAILED,
          workflowDefinition: {
            steps: [],
            settings: { run_as: 'sa-1' },
          } as Partial<WorkflowYaml> as WorkflowYaml,
          effectiveIdentity: { type: 'service_account', id: 'sa-1' },
        }),
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({ runAs: 'service_account', runAsInherited: false });
    });
  });

  describe('error handling', () => {
    it('should log error and not throw when reportEvent fails', () => {
      const workflowExecution = createMockWorkflowExecution();
      const error = new Error('Telemetry error');
      telemetry.reportEvent.mockImplementation(() => {
        throw error;
      });

      expect(() => {
        client.reportWorkflowExecutionCompleted({
          workflowExecution,
          stepExecutions: [],
        });
      }).not.toThrow();

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Error reporting event'));
    });
  });

  describe('timeout edge cases', () => {
    it('should handle missing timeout configuration', () => {
      const workflowExecution = createMockWorkflowExecution({
        workflowDefinition: {
          steps: [],
        } as unknown as WorkflowYaml,
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        timedOut: false,
      });
      expect(eventData).not.toHaveProperty('timeoutMs');
      expect(eventData).not.toHaveProperty('timeoutExceededByMs');
    });

    it('should handle invalid timeout format gracefully', () => {
      const workflowExecution = createMockWorkflowExecution({
        workflowDefinition: {
          steps: [],
          settings: {
            timeout: 'invalid-format',
          },
        } as unknown as WorkflowYaml,
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        timedOut: false,
      });
      expect(eventData).not.toHaveProperty('timeoutMs');
    });

    it('should not calculate timeout exceeded when not timed out', () => {
      const workflowExecution = createMockWorkflowExecution({
        status: ExecutionStatus.COMPLETED,
        workflowDefinition: {
          steps: [],
          settings: {
            timeout: '1m',
          },
        } as unknown as WorkflowYaml,
      });

      client.reportWorkflowExecutionCompleted({
        workflowExecution,
        stepExecutions: [],
      });

      const [, eventData] = telemetry.reportEvent.mock.calls[0];
      expect(eventData).toMatchObject({
        timedOut: false,
        timeoutMs: 60000,
      });
      expect(eventData).not.toHaveProperty('timeoutExceededByMs');
    });
  });
});
