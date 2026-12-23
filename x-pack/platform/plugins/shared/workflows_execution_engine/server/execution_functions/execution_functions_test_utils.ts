/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ByteSizeValue } from '@kbn/config-schema';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ExecutionStatus } from '@kbn/workflows';

import type { setupDependencies } from './setup_dependencies';
import type { WorkflowsExecutionEngineConfig } from '../config';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { MockWorkflowExecutionCursor } from '../workflow_context_manager/mocks/workflow_execution_cursor.mock';
// eslint-disable-next-line @kbn/imports/no_boundary_crossing
import { createMockWorkflowExecutionCursor } from '../workflow_context_manager/mocks/workflow_execution_cursor.mock';
import type { ContextDependencies } from '../workflow_context_manager/types';

export const createMockWorkflowExecutionEngineConfig = (): WorkflowsExecutionEngineConfig => ({
  enabled: true,
  storage: { source: 'plain_index', dataRetention: '90d' },
  eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
  maxWorkflowDepth: 10,
  logging: { console: true },
  maxResponseSize: new ByteSizeValue(10 * 1024 * 1024),
  eviction: {
    minPayloadSize: new ByteSizeValue(10 * 1024),
    maxCacheSize: new ByteSizeValue(10 * 1024 * 1024),
  },
  collectQueueMetrics: false,
  hitlExternalResume: { enabled: true },
});

export const createMockLogger = (): Logger =>
  ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }) as unknown as Logger;

export const createFakeKibanaRequest = (): KibanaRequest => ({ headers: {} }) as KibanaRequest;

export interface MockWorkflowRuntime {
  start: jest.Mock;
  resume: jest.Mock;
  getWorkflowExecutionStatus: jest.Mock;
  getWorkflowExecution: jest.Mock;
  executionCursor: MockWorkflowExecutionCursor;
}

export const createMockWorkflowRuntime = (): MockWorkflowRuntime => ({
  start: jest.fn().mockResolvedValue(undefined),
  resume: jest.fn().mockResolvedValue(undefined),
  getWorkflowExecutionStatus: jest.fn().mockReturnValue(ExecutionStatus.COMPLETED),
  getWorkflowExecution: jest.fn().mockReturnValue({
    isTestRun: false,
    status: ExecutionStatus.COMPLETED,
  }),
  executionCursor: createMockWorkflowExecutionCursor(),
});

export interface MockWorkflowExecutionRepository {
  getWorkflowExecutionById: jest.Mock;
  updateWorkflowExecution: jest.Mock;
}

export const createMockWorkflowExecutionRepository = (): MockWorkflowExecutionRepository => ({
  getWorkflowExecutionById: jest.fn().mockResolvedValue({
    id: 'test-workflow-run-id',
    workflowId: 'workflow',
    spaceId: 'default',
    status: ExecutionStatus.PENDING,
  }),
  updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
});

export const createMockStepExecutionRepository = (): jest.Mocked<StepExecutionRepository> =>
  ({
    bulkUpsert: jest.fn().mockResolvedValue(undefined),
    markNonTerminalStepsFailed: jest.fn().mockResolvedValue(undefined),
    getStepExecutionsByWorkflowExecution: jest.fn().mockResolvedValue([]),
  }) as unknown as jest.Mocked<StepExecutionRepository>;

export interface MockTelemetryClient {
  reportEventDrivenExecutionSuppressed: jest.Mock;
  reportWorkflowExecutionTaskPerformance: jest.Mock;
}

export const createMockTelemetryClient = (): MockTelemetryClient => ({
  reportEventDrivenExecutionSuppressed: jest.fn(),
  reportWorkflowExecutionTaskPerformance: jest.fn(),
});

export const buildMockSetupDependenciesReturn = (options: {
  workflowRuntime: MockWorkflowRuntime;
  workflowExecutionRepository: MockWorkflowExecutionRepository;
  telemetryClient?: MockTelemetryClient;
  loadSecrets?: jest.Mock;
}): Awaited<ReturnType<typeof setupDependencies>> =>
  ({
    workflowRuntime: options.workflowRuntime,
    stepExecutionRuntimeFactory: {},
    workflowExecutionState: {
      getWorkflowExecution: jest.fn().mockReturnValue({
        id: 'exec-1',
        workflowId: 'wf-1',
        spaceId: 'default',
        isTestRun: false,
        status: ExecutionStatus.WAITING,
      }),
      getLastFailedStepContext: jest.fn(),
    },
    stepIoService: {
      finishMetrics: jest.fn().mockReturnValue({
        writes: 0,
        reads: 0,
        liveHits: 0,
        cacheHits: 0,
        hitRate: 0,
        esFetches: 0,
        esFetchCalls: 0,
        esFetchTotalMs: 0,
        esFetchMaxMs: 0,
        esFetchAverageMs: 0,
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
      }),
    },
    workflowLogger: {},
    nodesFactory: {},
    workflowExecutionGraph: {},
    workflowTaskManager: { removeTasksForExecution: jest.fn().mockResolvedValue(undefined) },
    workflowExecutionRepository: options.workflowExecutionRepository,
    esClient: {},
    telemetryClient: options.telemetryClient ?? createMockTelemetryClient(),
    loadSecrets: options.loadSecrets ?? jest.fn().mockResolvedValue(true),
  }) as unknown as Awaited<ReturnType<typeof setupDependencies>>;

/** Payload passed to `workflowExecutionLoop` from `runWorkflow` / `resumeWorkflow` (mocked deps). */
export const getExpectedWorkflowExecutionLoopCallArgs = (options: {
  workflowRuntime: MockWorkflowRuntime;
  workflowExecutionRepository: MockWorkflowExecutionRepository;
  dependencies: ContextDependencies;
  fakeRequest: KibanaRequest;
  signal: AbortSignal;
}) => ({
  workflowRuntime: options.workflowRuntime,
  stepExecutionRuntimeFactory: {},
  workflowExecutionState: expect.any(Object),
  stepIoService: expect.any(Object),
  workflowExecutionRepository: options.workflowExecutionRepository,
  workflowLogger: {},
  eventQueue: undefined,
  nodesFactory: {},
  workflowExecutionGraph: {},
  esClient: {},
  fakeRequest: options.fakeRequest,
  coreStart: options.dependencies.coreStart,
  signal: options.signal,
  workflowTaskManager: { removeTasksForExecution: expect.any(Function) },
});
