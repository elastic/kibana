/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Facade tests for WorkflowsService.
 *
 * This file intentionally does NOT re-test behaviour that lives in sub-services.
 * Behavioural coverage belongs in:
 *   - services/workflow_crud_service.test.ts
 *   - services/workflow_execution_query_service.test.ts
 *   - api/lib/*.test.ts and task_defs/*.test.ts (library-function specs)
 *   - lib/wait_for_managed_workflow_install_readiness.test.ts
 *
 * The facade owns exactly four concerns:
 *   1. initPromise sequencing — every public method awaits init before delegating.
 *   2. error propagation from sub-services.
 *   3. managed install readiness gate — skip install/ready/orphan cleanup when not ready.
 *   4. managed install retries — run installs again after transient Elasticsearch errors.
 */

import type { DiagnosticResult, TransportResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import type { CoreSetup, CoreStart, ElasticsearchClient } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { workflowsExecutionEngineMock } from '@kbn/workflows-execution-engine/server/mocks';

import { WorkflowsService } from './workflows_management_service';
import { MANAGED_INSTALL_MAX_RETRIES } from '../lib/managed_install_retry';
import { waitForManagedWorkflowInstallReadiness } from '../lib/wait_for_managed_workflow_install_readiness';
import { WorkflowsElasticsearchUnavailableError } from '../lib/workflows_elasticsearch_unavailable_error';
import { ManagedWorkflowsService } from '../services/managed_workflows_service';
import type { HitlStepClaim } from '../services/mark_step_as_responded_updater';
import { WorkflowChangeHistoryService } from '../services/workflow_change_history_service';
import { WorkflowCrudService } from '../services/workflow_crud_service';
import { WorkflowExecutionQueryService } from '../services/workflow_execution_query_service';
import { WorkflowSearchService } from '../services/workflow_search_service';
import { WorkflowValidationService } from '../services/workflow_validation_service';
import type { WorkflowsServerPluginSetupDeps, WorkflowsServerPluginStartDeps } from '../types';

jest.mock('../services/workflow_change_history_service');
jest.mock('../lib/wait_for_managed_workflow_install_readiness', () => ({
  waitForManagedWorkflowInstallReadiness: jest.fn(),
}));

const MockedWorkflowChangeHistoryService = WorkflowChangeHistoryService as jest.MockedClass<
  typeof WorkflowChangeHistoryService
>;

const mockedWaitForManagedWorkflowInstallReadiness =
  waitForManagedWorkflowInstallReadiness as jest.MockedFunction<
    typeof waitForManagedWorkflowInstallReadiness
  >;

type PrototypeSpies = Record<string, jest.SpyInstance>;

const spyPrototype = <T extends object>(
  klass: { prototype: T },
  methods: ReadonlyArray<keyof T & string>
): PrototypeSpies => {
  const spies: PrototypeSpies = {};
  const prototype = klass.prototype as unknown as Record<string, jest.Mock>;
  for (const method of methods) {
    spies[method] = jest
      .spyOn(prototype, method)
      .mockResolvedValue({ facadeTest: method } as never);
  }
  return spies;
};

const makeEsClient = (): jest.Mocked<ElasticsearchClient> =>
  ({
    indices: {
      exists: jest.fn().mockResolvedValue(true),
      create: jest.fn(),
      putMapping: jest.fn(),
      getIndexTemplate: jest.fn().mockResolvedValue({}),
      putIndexTemplate: jest.fn(),
      getAlias: jest.fn().mockResolvedValue({}),
      putAlias: jest.fn(),
      get: jest.fn().mockResolvedValue({}),
      simulateIndexTemplate: jest.fn().mockResolvedValue({ template: { mappings: {} } }),
    },
    search: jest.fn(),
    index: jest.fn(),
    bulk: jest.fn(),
    delete: jest.fn(),
    deleteByQuery: jest.fn(),
  }) as unknown as jest.Mocked<ElasticsearchClient>;

const makePluginsStart = (): WorkflowsServerPluginStartDeps =>
  ({
    workflowsExecutionEngine: workflowsExecutionEngineMock.createStart(),
    taskManager: {
      schedule: jest.fn(),
      ensureScheduled: jest.fn(),
      fetch: jest.fn().mockResolvedValue({ docs: [] }),
      remove: jest.fn().mockResolvedValue(undefined),
    },
    actions: {
      getUnsecuredActionsClient: jest.fn().mockReturnValue({}),
      getActionsClientWithRequest: jest.fn().mockResolvedValue({}),
    },
    workflowsExtensions: {
      getAllTriggerDefinitions: jest.fn().mockReturnValue([]),
    },
  }) as unknown as WorkflowsServerPluginStartDeps;

const makeCoreStart = (esClient: ElasticsearchClient): CoreStart =>
  ({
    ...coreMock.createStart(),
    elasticsearch: { client: { asInternalUser: esClient } },
  }) as unknown as CoreStart;

const makeCoreSetup = (
  startServices: () => Promise<[CoreStart, WorkflowsServerPluginStartDeps]>
): CoreSetup<WorkflowsServerPluginStartDeps> =>
  ({
    getStartServices: startServices,
    status: {
      core$: { subscribe: jest.fn() },
    },
  }) as unknown as CoreSetup<WorkflowsServerPluginStartDeps>;

const makePluginsSetup = (): WorkflowsServerPluginSetupDeps =>
  ({}) as unknown as WorkflowsServerPluginSetupDeps;

describe('WorkflowsService (facade)', () => {
  let crudSpies: PrototypeSpies;
  let searchSpies: PrototypeSpies;
  let executionQuerySpies: PrototypeSpies;
  let validationSpies: PrototypeSpies;
  let managedSpies: PrototypeSpies;

  const buildService = async (): Promise<WorkflowsService> => {
    const coreStart = makeCoreStart(makeEsClient());
    const startServices = jest.fn().mockResolvedValue([coreStart, makePluginsStart()]);
    const service = new WorkflowsService(
      makeCoreSetup(startServices),
      makePluginsSetup(),
      loggerMock.create(),
      '9.0.0'
    );
    // Wait a tick so initialize() completes.
    await Promise.resolve();
    await Promise.resolve();
    return service;
  };

  beforeEach(() => {
    MockedWorkflowChangeHistoryService.mockImplementation(
      () =>
        ({
          initialize: jest.fn().mockResolvedValue(undefined),
          isInitialized: jest.fn().mockReturnValue(true),
        }) as unknown as WorkflowChangeHistoryService
    );
    mockedWaitForManagedWorkflowInstallReadiness.mockResolvedValue({ ready: true });
    crudSpies = spyPrototype(WorkflowCrudService, [
      'getWorkflow',
      'getWorkflowDocumentSource',
      'getManagedWorkflowDocumentsAllSpaces',
      'getWorkflowsByIds',
      'getWorkflowsSourceByIds',
      'createWorkflow',
      'bulkCreateWorkflows',
      'updateWorkflow',
      'deleteWorkflows',
      'disableAllWorkflows',
    ]);
    searchSpies = spyPrototype(WorkflowSearchService, [
      'getWorkflowsSubscribedToTrigger',
      'getWorkflows',
      'getWorkflowStats',
      'getWorkflowAggs',
    ]);
    executionQuerySpies = spyPrototype(WorkflowExecutionQueryService, [
      'getWorkflowExecution',
      'getChildWorkflowExecutions',
      'getExecutionStepExecutions',
      'getWorkflowExecutions',
      'getStepExecutions',
      'searchStepExecutions',
      'getExecutionLogs',
      'getStepLogs',
      'getStepExecution',
    ]);
    validationSpies = spyPrototype(WorkflowValidationService, [
      'getAvailableConnectors',
      'validateWorkflow',
      'getWorkflowZodSchema',
    ]);
    managedSpies = spyPrototype(ManagedWorkflowsService, [
      'installManagedWorkflow',
      'bulkInstallManagedWorkflows',
      'pluginReady',
      'cleanupUnregisteredOrphans',
      'markInstallIncomplete',
    ]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('initialization', () => {
    it('initializes change history at startup', async () => {
      const changeHistoryInstance = {
        initialize: jest.fn().mockResolvedValue(undefined),
        isInitialized: jest.fn().mockReturnValue(true),
      };
      MockedWorkflowChangeHistoryService.mockImplementation(
        () => changeHistoryInstance as unknown as WorkflowChangeHistoryService
      );

      const esClient = makeEsClient();
      const coreStart = makeCoreStart(esClient);
      const service = await (async () => {
        const startServices = jest.fn().mockResolvedValue([coreStart, makePluginsStart()]);
        const svc = new WorkflowsService(
          makeCoreSetup(startServices),
          makePluginsSetup(),
          loggerMock.create(),
          '9.0.0'
        );
        await Promise.resolve();
        await Promise.resolve();
        return svc;
      })();

      await service.getWorkflow('wf-1', 'default');

      expect(changeHistoryInstance.initialize).toHaveBeenCalledWith({
        elasticsearchClient: esClient,
        authService: coreStart.security!.authc,
        userProfileService: coreStart.userProfile,
      });
    });

    it('awaits initPromise before delegating to a sub-service', async () => {
      let releaseStartServices: (value: [CoreStart, WorkflowsServerPluginStartDeps]) => void = () =>
        undefined;
      const startServicesPromise = new Promise<[CoreStart, WorkflowsServerPluginStartDeps]>(
        (resolve) => {
          releaseStartServices = resolve;
        }
      );

      const startServices = jest.fn().mockReturnValue(startServicesPromise);
      const service = new WorkflowsService(
        makeCoreSetup(startServices),
        makePluginsSetup(),
        loggerMock.create(),
        '9.0.0'
      );

      const call = service.getWorkflow('wf-1', 'default');
      // Give the microtask queue a chance to run — the call must still be pending.
      await Promise.resolve();
      expect(crudSpies.getWorkflow).not.toHaveBeenCalled();

      releaseStartServices([makeCoreStart(makeEsClient()), makePluginsStart()]);

      await call;
      expect(crudSpies.getWorkflow).toHaveBeenCalledTimes(1);
    });
  });

  describe('delegation', () => {
    it('returns managed template values to their owning plugin', async () => {
      const source = {
        managed: true,
        managedBy: 'alertzero',
        managedTemplateValues: { autonomyLevel: 'assisted' },
        originManagedWorkflowId: 'system-security-watch-floor',
        spaceId: 'space-a',
        version: 4,
      };
      crudSpies.getWorkflowDocumentSource.mockResolvedValue(source);
      const service = await buildService();

      await expect(
        service.getInstalledManagedWorkflowState(
          'system-security-watch-floor-space-a',
          'space-a',
          'alertzero'
        )
      ).resolves.toEqual({
        workflowId: 'system-security-watch-floor-space-a',
        templateValues: { autonomyLevel: 'assisted' },
        definitionId: 'system-security-watch-floor',
        spaceId: 'space-a',
        documentVersion: 4,
      });
    });

    it('delegates CRUD reads and writes to WorkflowCrudService', async () => {
      const service = await buildService();
      const request = {} as any;

      await service.getWorkflow('wf-1', 'default', { includeDeleted: true });
      await service.getWorkflowsByIds(['a', 'b'], 'default', { includeDeleted: true });
      await service.getWorkflowsSourceByIds(['a'], 'default', ['name'], { includeDeleted: false });
      await service.createWorkflow({ name: 'n' } as any, 'default', request, {
        nameFallback: 'n Copy',
      });
      await service.bulkCreateWorkflows([{ name: 'n' } as any], 'default', request, {
        overwrite: true,
      });
      await service.updateWorkflow('wf-1', { name: 'new' } as any, 'default', request, {
        isManaged: false,
      });
      await service.deleteWorkflows(['wf-1'], 'default', { force: true }, request);
      await service.disableAllWorkflows('my-space', request);

      expect(crudSpies.getWorkflow).toHaveBeenCalledWith('wf-1', 'default', {
        includeDeleted: true,
      });
      expect(crudSpies.getWorkflowsByIds).toHaveBeenCalledWith(['a', 'b'], 'default', {
        includeDeleted: true,
      });
      expect(crudSpies.getWorkflowsSourceByIds).toHaveBeenCalledWith(['a'], 'default', ['name'], {
        includeDeleted: false,
      });
      expect(crudSpies.createWorkflow).toHaveBeenCalledWith({ name: 'n' }, 'default', request, {
        nameFallback: 'n Copy',
      });
      expect(crudSpies.bulkCreateWorkflows).toHaveBeenCalledWith(
        [{ name: 'n' }],
        'default',
        request,
        { overwrite: true }
      );
      expect(crudSpies.updateWorkflow).toHaveBeenCalledWith(
        'wf-1',
        { name: 'new' },
        'default',
        request,
        { isManaged: false }
      );
      expect(crudSpies.deleteWorkflows).toHaveBeenCalledWith(
        ['wf-1'],
        'default',
        { force: true },
        request
      );
      expect(crudSpies.disableAllWorkflows).toHaveBeenCalledWith('my-space', request);
    });

    it('reads soft-deleted workflows when gating workflow change history', async () => {
      const getHistory = jest.fn().mockResolvedValue({ total: 0, items: [] });
      MockedWorkflowChangeHistoryService.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            isInitialized: jest.fn().mockReturnValue(true),
            getHistory,
          }) as unknown as WorkflowChangeHistoryService
      );

      crudSpies.getWorkflowDocumentSource.mockResolvedValue({
        spaceId: 'default',
      } as never);

      const service = await buildService();

      await service.getHistoryForWorkflow('wf-1', 'default', { page: 1, perPage: 20 });

      expect(crudSpies.getWorkflowDocumentSource).toHaveBeenCalledWith('wf-1', 'default', {
        includeGlobal: true,
        includeDeleted: true,
      });
      expect(getHistory).toHaveBeenCalledWith('default', 'wf-1', { from: 0, size: 20 });
    });

    it('delegates search-side reads to WorkflowSearchService', async () => {
      const service = await buildService();

      await service.getWorkflowsSubscribedToTrigger('trig-1', 'default');
      await service.getWorkflows({ page: 1, size: 10 } as any, 'default', {
        includeExecutionHistory: true,
      });
      await service.getWorkflowStats('default', { includeExecutionStats: true });
      await service.getWorkflowAggs(['name'], 'default');
      await service.getWorkflowAggs(['tags'], 'default', { managedFilter: 'all' });

      expect(searchSpies.getWorkflowsSubscribedToTrigger).toHaveBeenCalledWith('trig-1', 'default');
      expect(searchSpies.getWorkflows).toHaveBeenCalledWith({ page: 1, size: 10 }, 'default', {
        includeExecutionHistory: true,
      });
      expect(searchSpies.getWorkflowStats).toHaveBeenCalledWith('default', {
        includeExecutionStats: true,
      });
      expect(searchSpies.getWorkflowAggs).toHaveBeenCalledWith(['name'], 'default');
      expect(searchSpies.getWorkflowAggs).toHaveBeenCalledWith(['tags'], 'default', {
        managedFilter: 'all',
      });
    });

    it('delegates execution reads to WorkflowExecutionQueryService', async () => {
      const service = await buildService();

      await service.getWorkflowExecution('exec-1', 'default', { includeInput: true });
      await service.getChildWorkflowExecutions('parent-1', 'default');
      await service.getExecutionStepExecutions(
        { executionId: 'exec-1', page: 1, size: 100 },
        'default'
      );
      await service.getWorkflowExecutions({ workflowId: 'wf-1' } as any, 'default');
      await service.getStepExecutions({ executionId: 'exec-1' } as any, 'default');
      await service.searchStepExecutions({ executionId: 'exec-1' } as any, 'default');
      await service.getExecutionLogs({ executionId: 'exec-1' } as any);
      await service.getStepLogs({ executionId: 'exec-1' } as any);
      await service.getStepExecution({ executionId: 'exec-1' } as any, 'default');

      expect(executionQuerySpies.getWorkflowExecution).toHaveBeenCalledWith('exec-1', 'default', {
        includeInput: true,
      });
      expect(executionQuerySpies.getChildWorkflowExecutions).toHaveBeenCalledWith(
        'parent-1',
        'default'
      );
      expect(executionQuerySpies.getExecutionStepExecutions).toHaveBeenCalledWith(
        { executionId: 'exec-1', page: 1, size: 100 },
        'default'
      );
      expect(executionQuerySpies.getWorkflowExecutions).toHaveBeenCalled();
      expect(executionQuerySpies.getStepExecutions).toHaveBeenCalled();
      expect(executionQuerySpies.searchStepExecutions).toHaveBeenCalled();
      expect(executionQuerySpies.getExecutionLogs).toHaveBeenCalled();
      expect(executionQuerySpies.getStepLogs).toHaveBeenCalled();
      expect(executionQuerySpies.getStepExecution).toHaveBeenCalled();
    });

    it('delegates validation operations to WorkflowValidationService', async () => {
      const service = await buildService();
      const request = {} as any;

      await service.getAvailableConnectors('default', request);
      await service.validateWorkflow('name: wf', 'default', request, {
        isManaged: false,
        includeVariableRules: false,
        includeEsqlRules: false,
      });
      await service.getWorkflowZodSchema({ loose: false }, 'default', request);

      expect(validationSpies.getAvailableConnectors).toHaveBeenCalledWith('default', request);
      expect(validationSpies.validateWorkflow).toHaveBeenCalledWith(
        'name: wf',
        'default',
        request,
        { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
      );
      expect(validationSpies.getWorkflowZodSchema).toHaveBeenCalledWith(
        { loose: false },
        'default',
        request
      );
    });
  });

  describe('error propagation', () => {
    it('surfaces rejections from sub-services untouched', async () => {
      const service = await buildService();
      const boom = new Error('sub-service failure');
      (crudSpies.getWorkflow as jest.SpyInstance).mockRejectedValueOnce(boom);

      await expect(service.getWorkflow('wf-1', 'default')).rejects.toBe(boom);
    });
  });

  describe('managed install readiness gate', () => {
    it('skips install, ready, and orphan cleanup when the gate is not ready', async () => {
      mockedWaitForManagedWorkflowInstallReadiness.mockResolvedValue({
        ready: false,
        reason: 'stopping',
      });
      const service = await buildService();

      await service.installManagedWorkflow('wf.managed' as any, { spaceId: 'default' }, 'owner');
      await service.pluginReady('owner');
      await service.cleanupUnregisteredOrphans(['owner']);

      expect(managedSpies.installManagedWorkflow).not.toHaveBeenCalled();
      expect(managedSpies.markInstallIncomplete).toHaveBeenCalledWith('owner');
      expect(managedSpies.pluginReady).not.toHaveBeenCalled();
      expect(managedSpies.cleanupUnregisteredOrphans).not.toHaveBeenCalled();
      expect(mockedWaitForManagedWorkflowInstallReadiness).toHaveBeenCalled();
    });

    it('marks install incomplete when install is gated out so ready reconcile stays safe', async () => {
      mockedWaitForManagedWorkflowInstallReadiness
        .mockResolvedValueOnce({ ready: false, reason: 'stopping' })
        .mockResolvedValueOnce({ ready: true });
      const service = await buildService();

      await service.installManagedWorkflow('wf.managed' as any, { spaceId: 'default' }, 'owner');
      await service.pluginReady('owner');

      expect(managedSpies.installManagedWorkflow).not.toHaveBeenCalled();
      expect(managedSpies.markInstallIncomplete).toHaveBeenCalledWith('owner');
      expect(managedSpies.pluginReady).toHaveBeenCalledWith('owner');
    });

    it('delegates install, ready, and orphan cleanup when the gate is ready', async () => {
      mockedWaitForManagedWorkflowInstallReadiness.mockResolvedValue({ ready: true });
      const service = await buildService();

      await service.installManagedWorkflow('wf.managed' as any, { spaceId: 'default' }, 'owner');
      await service.pluginReady('owner');
      await service.cleanupUnregisteredOrphans(['owner']);

      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledWith(
        'wf.managed',
        { spaceId: 'default' },
        'owner',
        undefined
      );
      expect(managedSpies.markInstallIncomplete).not.toHaveBeenCalled();
      expect(managedSpies.pluginReady).toHaveBeenCalledWith('owner');
      expect(managedSpies.cleanupUnregisteredOrphans).toHaveBeenCalledWith(['owner']);
    });

    it('skips a gated batch install and marks the install pass incomplete', async () => {
      mockedWaitForManagedWorkflowInstallReadiness.mockResolvedValue({
        ready: false,
        reason: 'stopping',
      });
      const service = await buildService();

      await expect(
        service.bulkInstallManagedWorkflows([{ id: 'wf.managed' as any, spaceId: '*' }], 'owner')
      ).resolves.toEqual({ failed: [] });

      expect(managedSpies.bulkInstallManagedWorkflows).not.toHaveBeenCalled();
      expect(managedSpies.markInstallIncomplete).toHaveBeenCalledWith('owner');
    });

    it('checks readiness once for a whole batch install', async () => {
      mockedWaitForManagedWorkflowInstallReadiness.mockResolvedValue({ ready: true });
      const service = await buildService();
      mockedWaitForManagedWorkflowInstallReadiness.mockClear();
      (managedSpies.bulkInstallManagedWorkflows as jest.SpyInstance).mockResolvedValueOnce({
        failed: [],
      });
      const items = [
        { id: 'wf.one' as any, spaceId: '*' },
        { id: 'wf.two' as any, spaceId: '*' },
      ];

      await service.bulkInstallManagedWorkflows(items, 'owner');

      expect(mockedWaitForManagedWorkflowInstallReadiness).toHaveBeenCalledTimes(1);
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenCalledWith(items, 'owner');
    });
  });

  describe('managed install transient Elasticsearch errors', () => {
    const noLivingConnections = () =>
      new errors.NoLivingConnectionsError(
        'There are no living connections',
        {} as DiagnosticResult
      );
    const serviceUnavailable = () =>
      new errors.ResponseError({
        statusCode: 503,
        headers: {},
        warnings: [],
        meta: {} as TransportResult['meta'],
        body: {
          error: {
            type: 'search_phase_execution_exception',
            reason: 'Search rejected due to missing shards [[.workflows-workflows-000001][0]]',
          },
        },
      } as TransportResult);
    const settle = <T>(promise: Promise<T>) =>
      promise.then(
        (value) => ({ value }),
        (error: Error) => ({ error })
      );

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('retries a batch install whose first read lost the Elasticsearch connection', async () => {
      const service = await buildService();
      mockedWaitForManagedWorkflowInstallReadiness.mockClear();
      (managedSpies.bulkInstallManagedWorkflows as jest.SpyInstance)
        .mockRejectedValueOnce(noLivingConnections())
        .mockResolvedValueOnce({ failed: [] });
      const items = [{ id: 'wf.one' as any, spaceId: '*' }];

      const result = settle(service.bulkInstallManagedWorkflows(items, 'owner'));
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await result).toEqual({ value: { failed: [] } });
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenCalledTimes(2);
      expect(mockedWaitForManagedWorkflowInstallReadiness).toHaveBeenCalledTimes(2);
    });

    it('installs the batch again when workflows failed on a transient Elasticsearch error', async () => {
      const service = await buildService();
      const items = [
        { id: 'wf.one' as any, spaceId: '*' },
        { id: 'wf.two' as any, spaceId: '*' },
      ];
      (managedSpies.bulkInstallManagedWorkflows as jest.SpyInstance)
        .mockResolvedValueOnce({
          failed: [
            { id: 'wf.two', workflowId: 'wf.two', spaceId: '*', error: serviceUnavailable() },
          ],
        })
        .mockResolvedValueOnce({ failed: [] });

      const result = settle(service.bulkInstallManagedWorkflows(items, 'owner'));
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await result).toEqual({ value: { failed: [] } });
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenCalledTimes(2);
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenLastCalledWith(items, 'owner');
    });

    it('retries a batch with a transient and a permanent failure, and keeps the permanent one', async () => {
      const service = await buildService();
      const items = [
        { id: 'wf.one' as any, spaceId: '*' },
        { id: 'wf.two' as any, spaceId: '*' },
      ];
      const permanent = {
        id: 'wf.one',
        workflowId: 'wf.one',
        spaceId: '*',
        error: new Error('duplicate'),
      };
      (managedSpies.bulkInstallManagedWorkflows as jest.SpyInstance)
        .mockResolvedValueOnce({
          failed: [
            permanent,
            { id: 'wf.two', workflowId: 'wf.two', spaceId: '*', error: serviceUnavailable() },
          ],
        })
        .mockResolvedValueOnce({ failed: [permanent] });

      const result = settle(service.bulkInstallManagedWorkflows(items, 'owner'));
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await result).toEqual({ value: { failed: [permanent] } });
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenCalledTimes(2);
    });

    it('retries a single install that got a 503 response', async () => {
      const service = await buildService();
      (managedSpies.installManagedWorkflow as jest.SpyInstance)
        .mockRejectedValueOnce(serviceUnavailable())
        .mockResolvedValueOnce(undefined);

      const result = settle(
        service.installManagedWorkflow('wf.managed' as any, { spaceId: '*' }, 'owner')
      );
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await result).toEqual({ value: undefined });
      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledTimes(2);
    });

    it('does not retry an install that failed for good', async () => {
      const service = await buildService();
      const ownerMismatch = new Error('Managed workflow is owned by another plugin');
      (managedSpies.installManagedWorkflow as jest.SpyInstance).mockRejectedValueOnce(
        ownerMismatch
      );

      await expect(
        service.installManagedWorkflow('wf.managed' as any, { spaceId: '*' }, 'owner')
      ).rejects.toBe(ownerMismatch);
      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledTimes(1);
    });

    it('does not retry a batch whose failures are all permanent', async () => {
      const service = await buildService();
      const failed = [
        { id: 'wf.one', workflowId: 'wf.one', spaceId: '*', error: new Error('duplicate') },
      ];
      (managedSpies.bulkInstallManagedWorkflows as jest.SpyInstance).mockResolvedValueOnce({
        failed,
      });

      await expect(
        service.bulkInstallManagedWorkflows([{ id: 'wf.one' as any, spaceId: '*' }], 'owner')
      ).resolves.toEqual({ failed });
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenCalledTimes(1);
    });

    it('gives up after the last retry with a typed error that keeps the Elasticsearch error', async () => {
      const service = await buildService();
      const esError = noLivingConnections();
      (managedSpies.installManagedWorkflow as jest.SpyInstance).mockRejectedValue(esError);

      const result = settle(
        service.installManagedWorkflow('wf.managed' as any, { spaceId: '*' }, 'owner')
      );
      await jest.advanceTimersByTimeAsync(60_000);

      const { error } = (await result) as { error: WorkflowsElasticsearchUnavailableError };
      expect(error).toBeInstanceOf(WorkflowsElasticsearchUnavailableError);
      expect(error.cause).toBe(esError);
      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledTimes(
        MANAGED_INSTALL_MAX_RETRIES + 1
      );
    });

    it('does not retry a request-scoped install, and answers with a typed 503 error', async () => {
      const service = await buildService();
      const esError = noLivingConnections();
      (managedSpies.installManagedWorkflow as jest.SpyInstance).mockRejectedValue(esError);

      const result = settle(
        service.installManagedWorkflow(
          'wf.managed' as any,
          { spaceId: 'default' },
          'owner',
          httpServerMock.createKibanaRequest()
        )
      );

      const { error } = (await result) as { error: WorkflowsElasticsearchUnavailableError };
      expect(error).toBeInstanceOf(WorkflowsElasticsearchUnavailableError);
      expect(error.statusCode).toBe(503);
      expect(error.cause).toBe(esError);
      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledTimes(1);
    });

    it('does not retry an install after the plugin called ready()', async () => {
      const service = await buildService();
      jest.spyOn(ManagedWorkflowsService.prototype, 'isPluginReady').mockReturnValue(true);
      (managedSpies.bulkInstallManagedWorkflows as jest.SpyInstance).mockRejectedValue(
        noLivingConnections()
      );

      const result = settle(
        service.bulkInstallManagedWorkflows([{ id: 'wf.one' as any, spaceId: '*' }], 'owner')
      );

      expect(await result).toEqual({ error: expect.any(WorkflowsElasticsearchUnavailableError) });
      expect(managedSpies.bulkInstallManagedWorkflows).toHaveBeenCalledTimes(1);
    });

    it('rethrows a permanent error of a request-scoped install untouched', async () => {
      const service = await buildService();
      const ownerMismatch = new Error('Managed workflow is owned by another plugin');
      (managedSpies.installManagedWorkflow as jest.SpyInstance).mockRejectedValueOnce(
        ownerMismatch
      );

      await expect(
        service.installManagedWorkflow(
          'wf.managed' as any,
          { spaceId: 'default' },
          'owner',
          httpServerMock.createKibanaRequest()
        )
      ).rejects.toBe(ownerMismatch);
    });

    it('stops retrying when Kibana stops and marks the install pass incomplete', async () => {
      const service = await buildService();
      (managedSpies.installManagedWorkflow as jest.SpyInstance).mockRejectedValue(
        noLivingConnections()
      );

      const result = settle(
        service.installManagedWorkflow('wf.managed' as any, { spaceId: '*' }, 'owner')
      );
      await jest.advanceTimersByTimeAsync(0);
      mockedWaitForManagedWorkflowInstallReadiness.mockResolvedValue({
        ready: false,
        reason: 'stopping',
      });
      service.setStopping(true);

      expect(await result).toEqual({ value: undefined });
      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledTimes(1);
      expect(managedSpies.markInstallIncomplete).toHaveBeenCalledWith('owner');
    });

    it('runs ready() reconciliation again after a transient Elasticsearch error', async () => {
      const service = await buildService();
      (managedSpies.pluginReady as jest.SpyInstance)
        .mockRejectedValueOnce(serviceUnavailable())
        .mockResolvedValueOnce(undefined);

      const result = settle(service.pluginReady('owner'));
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await result).toEqual({ value: undefined });
      expect(managedSpies.pluginReady).toHaveBeenCalledTimes(2);
      expect(managedSpies.markInstallIncomplete).not.toHaveBeenCalled();
    });

    it('does not run ready() reconciliation again after a permanent error', async () => {
      const service = await buildService();
      const permanent = new Error('Managed workflow definition is invalid');
      (managedSpies.pluginReady as jest.SpyInstance).mockRejectedValueOnce(permanent);

      await expect(service.pluginReady('owner')).rejects.toBe(permanent);
      expect(managedSpies.pluginReady).toHaveBeenCalledTimes(1);
    });

    it('runs the global orphan cleanup again after a transient Elasticsearch error', async () => {
      const service = await buildService();
      (managedSpies.cleanupUnregisteredOrphans as jest.SpyInstance)
        .mockRejectedValueOnce(noLivingConnections())
        .mockResolvedValueOnce(undefined);

      const result = settle(service.cleanupUnregisteredOrphans(['owner']));
      await jest.advanceTimersByTimeAsync(5_000);

      expect(await result).toEqual({ value: undefined });
      expect(managedSpies.cleanupUnregisteredOrphans).toHaveBeenCalledTimes(2);
    });
  });

  describe('managed install request forwarding', () => {
    it('forwards the caller request to the managed workflow service', async () => {
      const service = await buildService();
      const request = httpServerMock.createKibanaRequest();

      await service.installManagedWorkflow(
        'system-example-greeting',
        { spaceId: 'default' },
        'owner',
        request
      );

      expect(managedSpies.installManagedWorkflow).toHaveBeenCalledWith(
        'system-example-greeting',
        { spaceId: 'default' },
        'owner',
        request
      );
    });
  });

  describe('listWaitingForInputSteps', () => {
    it('delegates to WorkflowExecutionQueryService.listWaitingForInputSteps after init', async () => {
      // Behavioural coverage for this method lives next to the implementation
      // in `services/workflow_execution_query_service.test.ts`. This facade
      // test only asserts the delegation shape.
      const listSpy = jest
        .spyOn(WorkflowExecutionQueryService.prototype, 'listWaitingForInputSteps')
        .mockResolvedValue({ results: [], total: 0 } as never);
      try {
        const service = await buildService();
        await service.listWaitingForInputSteps('my-space', { page: 2, perPage: 25 });
        expect(listSpy).toHaveBeenCalledWith('my-space', { page: 2, perPage: 25 });
      } finally {
        listSpy.mockRestore();
      }
    });
  });

  const claim: HitlStepClaim = {
    respondedBy: 'alice',
    respondedAt: '2026-04-29T10:00:00.000Z',
    channel: 'inbox',
    strippedToken: {
      hash: 'hash',
      expiresAt: '2099-01-01T00:00:00.000Z',
      source: 'input',
      mirroredOnInput: false,
    },
  };

  describe('markStepAsResponded', () => {
    it('resolves the responder via the security service and delegates with full audit metadata', async () => {
      // The service owns username resolution so callers cannot spoof audit identity.
      // Behavioral coverage of the ES update lives in the query-service tests.
      const markSpy = jest
        .spyOn(WorkflowExecutionQueryService.prototype, 'markStepAsResponded')
        .mockResolvedValue(claim);
      try {
        const service = await buildService();
        const request = { headers: {} } as unknown as Parameters<
          typeof service.markStepAsResponded
        >[2];
        await expect(
          service.markStepAsResponded('step-exec-1', 'run-1', request, 'inbox', 'default')
        ).resolves.toBe(claim);

        expect(markSpy).toHaveBeenCalledWith(
          'step-exec-1',
          'run-1',
          expect.objectContaining({
            channel: 'inbox',
            // The mock security service returns `system` for fake
            // requests; the real service swaps in the actual user.
            respondedBy: expect.any(String),
            respondedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
          }),
          'default',
          undefined
        );
      } finally {
        markSpy.mockRestore();
      }
    });

    it('forwards the refresh option to the query service', async () => {
      const markSpy = jest
        .spyOn(WorkflowExecutionQueryService.prototype, 'markStepAsResponded')
        .mockResolvedValue(claim);
      try {
        const service = await buildService();
        const request = { headers: {} } as unknown as Parameters<
          typeof service.markStepAsResponded
        >[2];
        await service.markStepAsResponded('step-exec-1', 'run-1', request, 'proposals', 'default', {
          refreshImmediately: true,
        });

        expect(markSpy).toHaveBeenCalledWith(
          'step-exec-1',
          'run-1',
          expect.objectContaining({ channel: 'proposals' }),
          'default',
          { refreshImmediately: true }
        );
      } finally {
        markSpy.mockRestore();
      }
    });
  });

  describe('claimHitlStepForExternalResume', () => {
    it('scopes the claim to the execution the link resolved, stamps the external channel and returns the claim', async () => {
      const markSpy = jest
        .spyOn(WorkflowExecutionQueryService.prototype, 'markStepAsResponded')
        .mockResolvedValue(claim);
      try {
        const service = await buildService();

        await expect(
          service.claimHitlStepForExternalResume(
            'step-exec-1',
            'run-1',
            'external_resume:step-exec-1',
            'default'
          )
        ).resolves.toBe(claim);

        expect(markSpy).toHaveBeenCalledWith(
          'step-exec-1',
          'run-1',
          {
            respondedBy: 'external_resume:step-exec-1',
            respondedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            channel: 'external',
          },
          'default'
        );
      } finally {
        markSpy.mockRestore();
      }
    });
  });

  describe('releaseHitlStepClaim', () => {
    it('delegates to WorkflowExecutionQueryService.releaseHitlStepClaim after init', async () => {
      const releaseSpy = jest
        .spyOn(WorkflowExecutionQueryService.prototype, 'releaseHitlStepClaim')
        .mockResolvedValue(true);
      try {
        const service = await buildService();

        await expect(service.releaseHitlStepClaim('step-exec-1', claim, 'default')).resolves.toBe(
          true
        );

        expect(releaseSpy).toHaveBeenCalledWith('step-exec-1', claim, 'default');
      } finally {
        releaseSpy.mockRestore();
      }
    });
  });
});
