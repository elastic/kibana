/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ByteSizeValue } from '@kbn/config-schema';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { isGraphBuildError, WorkflowGraph } from '@kbn/workflows/graph';
import { mockContextDependencies } from './__mock__/context_dependencies';
import { setupDependencies } from './setup_dependencies';
import { WorkflowGraphSetupError } from './workflow_graph_setup_error';
import type { WorkflowsExecutionEngineConfig } from '../config';
import { ConnectorExecutor } from '../connector_executor';
import { WorkflowExecutionTelemetryClient } from '../lib/telemetry/workflow_execution_telemetry_client';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { WorkflowsExecutionEnginePluginStart } from '../types';

import '../workflow_event_logger/mocks';
jest.mock('../repositories/workflow_execution_repository');
jest.mock('../connector_executor');
jest.mock('@kbn/workflows/graph');

const mockWorkflowsExecutionEngine = {
  __internalStorage: {
    executionsIoDataClient: {
      getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
      bulkCreate: jest.fn().mockResolvedValue({ items: [], errors: false }),
    },
  },
} as unknown as WorkflowsExecutionEnginePluginStart;

describe('setupDependencies', () => {
  const workflowRunId = 'test-workflow-run-id';
  const spaceId = 'default';

  const mockWorkflowExecution = {
    id: workflowRunId,
    workflowId: 'test-workflow',
    workflowDefinition: {
      name: 'Test Workflow',
      steps: [],
    },
    spaceId,
    status: 'running',
    startedAt: Date.now(),
  };

  const mockScopedActionsClient = {
    getAll: jest.fn(),
    execute: jest.fn(),
  };

  const mockLogger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    get: jest.fn().mockReturnThis(),
  } as unknown as Logger;

  const mockConfig: WorkflowsExecutionEngineConfig = {
    enabled: true,
    storage: { source: 'plain_index', dataRetention: '90d' },
    eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
    maxWorkflowDepth: 10,
    logging: {
      console: true,
    },
    maxResponseSize: new ByteSizeValue(10 * 1024 * 1024),
    eviction: {
      maxCacheSize: new ByteSizeValue(10 * 1024 * 1024),
      minPayloadSize: new ByteSizeValue(10 * 1024),
    },
    collectQueueMetrics: false,
    hitlExternalResume: { enabled: true },
  };

  let mockDependencies: ReturnType<typeof mockContextDependencies>;
  let mockWorkflowExecutionRepository: jest.Mocked<WorkflowExecutionRepository>;
  let mockStepExecutionRepository: jest.Mocked<StepExecutionRepository>;

  beforeEach(() => {
    jest.clearAllMocks();

    mockDependencies = mockContextDependencies();
    mockDependencies.actions.getActionsClientWithRequest = jest
      .fn()
      .mockResolvedValue(mockScopedActionsClient);

    mockWorkflowExecutionRepository = {
      getWorkflowExecutionById: jest.fn().mockResolvedValue(mockWorkflowExecution),
      updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<WorkflowExecutionRepository>;

    mockStepExecutionRepository = {} as unknown as jest.Mocked<StepExecutionRepository>;

    (WorkflowExecutionRepository as jest.Mock).mockImplementation(
      () => mockWorkflowExecutionRepository
    );

    const mockWorkflowGraph = {
      fromWorkflowDefinition: jest.fn().mockReturnThis(),
      getStepGraph: jest.fn().mockReturnThis(),
      topologicalOrder: ['entry-node'],
      getNode: jest.fn().mockReturnValue({ id: 'entry-node' }),
      getNodeStack: jest.fn().mockReturnValue([]),
      getAllNodes: jest.fn().mockReturnValue([]),
      getEdges: jest.fn().mockReturnValue([]),
      getInnerStepIds: jest.fn().mockReturnValue(new Set()),
      getWorkflowLevelTimeout: jest.fn(),
    };
    (WorkflowGraph.fromWorkflowDefinition as jest.Mock) = jest
      .fn()
      .mockReturnValue(mockWorkflowGraph);
  });

  it('should use user-scoped ES client from coreStart', async () => {
    const mockScopedClient = {
      search: jest.fn(),
      index: jest.fn(),
    } as unknown as ElasticsearchClient;

    const mockAsCurrentUser = mockScopedClient;
    const mockAsScoped = jest.fn().mockReturnValue({
      asCurrentUser: mockAsCurrentUser,
    });

    mockDependencies.coreStart.elasticsearch.client.asScoped = mockAsScoped;

    const mockFakeRequest = {
      headers: {},
    } as KibanaRequest;

    const result = await setupDependencies(
      workflowRunId,
      spaceId,
      mockLogger,
      mockConfig,
      mockDependencies,
      mockWorkflowExecutionRepository,
      mockStepExecutionRepository,
      mockFakeRequest,
      mockWorkflowsExecutionEngine
    );

    expect(mockAsScoped).toHaveBeenCalledWith(mockFakeRequest);
    expect(result.esClient).toBe(mockAsCurrentUser);
    expect(result.telemetryClient).toBeInstanceOf(WorkflowExecutionTelemetryClient);
  });

  it('should use scoped actions client with fakeRequest', async () => {
    const mockScopedClient = {
      search: jest.fn(),
      index: jest.fn(),
    } as unknown as ElasticsearchClient;

    mockDependencies.coreStart.elasticsearch.client.asScoped = jest.fn().mockReturnValue({
      asCurrentUser: mockScopedClient,
    });

    const mockFakeRequest = {
      headers: {},
    } as KibanaRequest;

    await setupDependencies(
      workflowRunId,
      spaceId,
      mockLogger,
      mockConfig,
      mockDependencies,
      mockWorkflowExecutionRepository,
      mockStepExecutionRepository,
      mockFakeRequest,
      mockWorkflowsExecutionEngine
    );

    expect(mockDependencies.actions.getActionsClientWithRequest).toHaveBeenCalledWith(
      mockFakeRequest
    );
  });

  it('should give the connector executor the identity stored on the execution', async () => {
    const storedExecution = {
      ...mockWorkflowExecution,
      executedBy: 'u_alice',
      executedByUser: { name: 'Alice', username: 'alice', profileUid: 'u_alice' },
      effectiveIdentity: { type: 'service_account', id: 'kibana/workflow_bot' },
    };
    mockWorkflowExecutionRepository.getWorkflowExecutionById = jest
      .fn()
      .mockResolvedValue(storedExecution);

    await setupDependencies(
      workflowRunId,
      spaceId,
      mockLogger,
      mockConfig,
      mockDependencies,
      mockWorkflowExecutionRepository,
      mockStepExecutionRepository,
      { headers: {} } as KibanaRequest,
      mockWorkflowsExecutionEngine
    );

    expect(ConnectorExecutor).toHaveBeenCalledWith(mockScopedActionsClient, {
      id: workflowRunId,
      workflowId: 'test-workflow',
      executedByUser: storedExecution.executedByUser,
      effectiveIdentity: storedExecution.effectiveIdentity,
    });
  });

  describe('WorkflowGraph', () => {
    beforeEach(() => {
      const mockScopedClient = {
        search: jest.fn(),
        index: jest.fn(),
      } as unknown as ElasticsearchClient;

      mockDependencies.coreStart.elasticsearch.client.asScoped = jest.fn().mockReturnValue({
        asCurrentUser: mockScopedClient,
      });
    });

    it('should call fromWorkflowDefinition with correct workflow definition', async () => {
      const mockFakeRequest = {
        headers: {},
      } as KibanaRequest;

      await setupDependencies(
        workflowRunId,
        spaceId,
        mockLogger,
        mockConfig,
        mockDependencies,
        mockWorkflowExecutionRepository,
        mockStepExecutionRepository,
        mockFakeRequest,
        mockWorkflowsExecutionEngine
      );

      expect(WorkflowGraph.fromWorkflowDefinition).toHaveBeenCalledWith(
        mockWorkflowExecution.workflowDefinition,
        expect.anything()
      );
    });

    it('should call fromWorkflowDefinition with correct default settings', async () => {
      const mockFakeRequest = {
        headers: {},
      } as KibanaRequest;

      await setupDependencies(
        workflowRunId,
        spaceId,
        mockLogger,
        mockConfig,
        mockDependencies,
        mockWorkflowExecutionRepository,
        mockStepExecutionRepository,
        mockFakeRequest,
        mockWorkflowsExecutionEngine
      );

      expect(WorkflowGraph.fromWorkflowDefinition).toHaveBeenCalledWith(expect.anything(), {
        timeout: '6h',
      });
    });
  });

  describe('graph build failure', () => {
    beforeEach(() => {
      const mockScopedClient = {
        search: jest.fn(),
        index: jest.fn(),
      } as unknown as ElasticsearchClient;
      mockDependencies.coreStart.elasticsearch.client.asScoped = jest.fn().mockReturnValue({
        asCurrentUser: mockScopedClient,
      });
    });

    it('persists the execution as FAILED and throws WorkflowGraphSetupError on a GraphBuildError', async () => {
      const mockFakeRequest = { headers: {} } as KibanaRequest;
      const buildError = new Error(
        'Parallel step "outer" has a branch body with nested flow-control, which is not supported yet.'
      );
      (WorkflowGraph.fromWorkflowDefinition as jest.Mock) = jest.fn(() => {
        throw buildError;
      });
      (isGraphBuildError as unknown as jest.Mock).mockReturnValue(true);

      await expect(
        setupDependencies(
          workflowRunId,
          spaceId,
          mockLogger,
          mockConfig,
          mockDependencies,
          mockWorkflowExecutionRepository,
          mockStepExecutionRepository,
          mockFakeRequest,
          mockWorkflowsExecutionEngine
        )
      ).rejects.toBeInstanceOf(WorkflowGraphSetupError);

      expect(mockWorkflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          id: workflowRunId,
          status: 'failed',
          error: expect.objectContaining({ message: buildError.message }),
        })
      );
    });

    it('rethrows non-graph-build errors unchanged (no clean-failure persistence)', async () => {
      const mockFakeRequest = { headers: {} } as KibanaRequest;
      const otherError = new Error('some other failure');
      (WorkflowGraph.fromWorkflowDefinition as jest.Mock) = jest.fn(() => {
        throw otherError;
      });
      (isGraphBuildError as unknown as jest.Mock).mockReturnValue(false);

      await expect(
        setupDependencies(
          workflowRunId,
          spaceId,
          mockLogger,
          mockConfig,
          mockDependencies,
          mockWorkflowExecutionRepository,
          mockStepExecutionRepository,
          mockFakeRequest,
          mockWorkflowsExecutionEngine
        )
      ).rejects.toBe(otherError);

      expect(mockWorkflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  it('throws when the workflow execution document is missing', async () => {
    const mockFakeRequest = { headers: {} } as KibanaRequest;
    mockWorkflowExecutionRepository.getWorkflowExecutionById = jest.fn().mockResolvedValue(null);

    const mockScopedClient = {
      search: jest.fn(),
      index: jest.fn(),
    } as unknown as ElasticsearchClient;
    mockDependencies.coreStart.elasticsearch.client.asScoped = jest.fn().mockReturnValue({
      asCurrentUser: mockScopedClient,
    });

    await expect(
      setupDependencies(
        workflowRunId,
        spaceId,
        mockLogger,
        mockConfig,
        mockDependencies,
        mockWorkflowExecutionRepository,
        mockStepExecutionRepository,
        mockFakeRequest,
        mockWorkflowsExecutionEngine
      )
    ).rejects.toThrow(`Workflow execution with ID ${workflowRunId} not found`);

    expect(mockWorkflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
      workflowRunId,
      spaceId
    );
  });

  describe('workflowsExtensions', () => {
    beforeEach(() => {
      const mockScopedClient = {
        search: jest.fn(),
        index: jest.fn(),
      } as unknown as ElasticsearchClient;

      mockDependencies.coreStart.elasticsearch.client.asScoped = jest.fn().mockReturnValue({
        asCurrentUser: mockScopedClient,
      });
    });

    it('should await workflowsExtensions.isReady before reading the workflow execution', async () => {
      const mockFakeRequest = { headers: {} } as KibanaRequest;

      let isReadyResolved = false;
      let resolveIsReady!: () => void;
      const isReadyPromise = new Promise<void>((resolve) => {
        resolveIsReady = () => {
          isReadyResolved = true;
          resolve();
        };
      });
      (mockDependencies.workflowsExtensions.isReady as jest.Mock).mockReturnValue(isReadyPromise);

      const setupPromise = setupDependencies(
        workflowRunId,
        spaceId,
        mockLogger,
        mockConfig,
        mockDependencies,
        mockWorkflowExecutionRepository,
        mockStepExecutionRepository,
        mockFakeRequest,
        mockWorkflowsExecutionEngine
      );

      // Let any microtasks before the isReady await run
      await Promise.resolve();

      expect(mockDependencies.workflowsExtensions.isReady).toHaveBeenCalledTimes(1);
      expect(isReadyResolved).toBe(false);
      expect(mockWorkflowExecutionRepository.getWorkflowExecutionById).not.toHaveBeenCalled();

      resolveIsReady();
      await setupPromise;

      expect(mockWorkflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
        workflowRunId,
        spaceId
      );
    });
  });
});
