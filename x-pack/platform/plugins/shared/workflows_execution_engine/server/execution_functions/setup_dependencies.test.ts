/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ByteSizeValue } from '@kbn/config-schema';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { WorkflowRepository } from '@kbn/workflows';
import { isGraphBuildError, WorkflowGraph } from '@kbn/workflows/graph';
import { mockContextDependencies } from './__mock__/context_dependencies';
import { setupDependencies } from './setup_dependencies';
import { WorkflowGraphSetupError } from './workflow_graph_setup_error';
import type { WorkflowsExecutionEngineConfig } from '../config';
import { ConnectorExecutor } from '../connector_executor';
import { WorkflowExecutionTelemetryClient } from '../lib/telemetry/workflow_execution_telemetry_client';
import { workflowsExecutionEngineMock } from '../mocks';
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

  describe('secrets', () => {
    const mockFakeRequest = httpServerMock.createKibanaRequest({ spaceId });
    const executionWith = (url: string) => {
      const workflowDefinition = {
        name: 'Test Workflow',
        steps: [{ name: 'call', type: 'http', with: { url } }],
      };
      return {
        ...mockWorkflowExecution,
        workflowDefinition,
        yaml: JSON.stringify(workflowDefinition),
      };
    };
    const secretsStartOf = (result: { values?: Map<string, string>; missing?: string[] }) => ({
      getClient: jest.fn(),
      getProvidersClient: jest.fn(),
      getResolver: jest.fn(() => ({
        resolve: jest.fn(async () => ({
          values: new Map<string, string>(),
          missing: [],
          unreadable: [],
          invalid: [],
          ...result,
        })),
      })),
    });
    let workflowsExecutionEngine: ReturnType<typeof workflowsExecutionEngineMock.createStart>;
    const setup = (secretsStart: ReturnType<typeof secretsStartOf> | undefined) =>
      setupDependencies(
        workflowRunId,
        spaceId,
        mockLogger,
        mockConfig,
        { ...mockDependencies, secretsStart },
        mockWorkflowExecutionRepository,
        mockStepExecutionRepository,
        mockFakeRequest,
        workflowsExecutionEngine
      );

    beforeEach(() => {
      workflowsExecutionEngine = workflowsExecutionEngineMock.createStart();
      mockDependencies.coreStart.elasticsearch.client.asScoped = jest.fn().mockReturnValue({
        asCurrentUser: {},
      });
      jest.spyOn(WorkflowRepository.prototype, 'isGlobalWorkflowRealtime').mockResolvedValue(false);
    });

    describe('when a secret is missing', () => {
      const execution = executionWith('https://x/{{ secrets.token }}');
      const failMissingSecret = async (stored: Record<string, unknown>) => {
        mockWorkflowExecutionRepository.getWorkflowExecutionById = jest
          .fn()
          .mockResolvedValue(execution);
        mockWorkflowExecutionRepository.getWorkflowExecutionWithVersion = jest
          .fn()
          .mockResolvedValue({
            execution: { ...execution, stepExecutionIds: ['wait-1'], ...stored },
            seqNo: 1,
            primaryTerm: 1,
          });
        mockWorkflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion = jest
          .fn()
          .mockResolvedValue(true);
        mockStepExecutionRepository.markNonTerminalStepsFailed = jest.fn();
        mockStepExecutionRepository.getStepExecutionsByWorkflowExecution = jest
          .fn()
          .mockResolvedValue([{ id: 'wait-1', status: 'waiting' }]);
        mockStepExecutionRepository.bulkUpsert = jest.fn();

        const secretsStart = secretsStartOf({ missing: ['token'] });
        const { loadSecrets } = await setup(secretsStart);
        expect(secretsStart.getResolver).not.toHaveBeenCalled();

        await expect(loadSecrets()).resolves.toBe(false);
      };

      it('fails the execution and the steps left open', async () => {
        await failMissingSecret({});

        expect(mockStepExecutionRepository.markNonTerminalStepsFailed).toHaveBeenCalledWith(
          workflowRunId,
          expect.objectContaining({ type: 'WorkflowSecretsError' }),
          ['wait-1']
        );
        expect(
          mockWorkflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            id: workflowRunId,
            status: 'failed',
            error: expect.objectContaining({
              type: 'WorkflowSecretsError',
              message: expect.stringContaining('"token"'),
            }),
          }),
          { seqNo: 1, primaryTerm: 1 }
        );
      });

      it('emits the failure event of the run', async () => {
        await failMissingSecret({});

        expect(workflowsExecutionEngine.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
        expect(workflowsExecutionEngine.triggerEvents.emitEvent).toHaveBeenCalledWith({
          triggerId: 'workflows.failed',
          request: mockFakeRequest,
          payload: expect.objectContaining({
            execution: expect.objectContaining({ id: workflowRunId }),
            error: { message: expect.stringContaining('"token"') },
          }),
        });
      });

      it('cancels the run when a cancel was requested', async () => {
        await failMissingSecret({ cancelRequested: true, cancellationReason: 'Cancelled by user' });

        expect(mockStepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();
        expect(mockStepExecutionRepository.bulkUpsert).toHaveBeenCalledWith([
          expect.objectContaining({ id: 'wait-1', status: 'cancelled' }),
        ]);
        expect(
          mockWorkflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
        ).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }), {
          seqNo: 1,
          primaryTerm: 1,
        });
        expect(workflowsExecutionEngine.triggerEvents.emitEvent).not.toHaveBeenCalled();
      });

      it('leaves a finished run as it is', async () => {
        await failMissingSecret({ status: 'completed' });

        expect(
          mockWorkflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
        ).not.toHaveBeenCalled();
        expect(mockStepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
        expect(workflowsExecutionEngine.triggerEvents.emitEvent).not.toHaveBeenCalled();
      });
    });

    it('reads no secrets for a workflow that has none', async () => {
      const secretsStart = secretsStartOf({});

      const { loadSecrets } = await setup(secretsStart);
      await expect(loadSecrets()).resolves.toBe(true);

      expect(secretsStart.getResolver).not.toHaveBeenCalled();
    });

    it('rethrows any other failure as it is, without persisting the execution', async () => {
      mockWorkflowExecutionRepository.getWorkflowExecutionById = jest
        .fn()
        .mockResolvedValue(executionWith('https://x/{{ secrets.token }}'));
      const failure = new Error('storage is down');
      const secretsStart = {
        getClient: jest.fn(),
        getProvidersClient: jest.fn(),
        getResolver: jest.fn(() => ({
          resolve: jest.fn().mockRejectedValue(failure),
        })),
      };

      const { loadSecrets } = await setup(secretsStart);
      await expect(loadSecrets()).rejects.toBe(failure);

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
