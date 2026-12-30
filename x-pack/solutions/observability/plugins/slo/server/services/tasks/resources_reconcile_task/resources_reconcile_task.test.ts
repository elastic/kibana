/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as EsErrors } from '@elastic/elasticsearch';
import type { IngestPipeline } from '@elastic/elasticsearch/lib/api/types';
import type { LoggerFactory } from '@kbn/core/server';
import { coreMock, elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { SLOPluginStartDependencies } from '../../../types';
import type { ResourceInstallState } from '../../resource_install_state';
import { ResourcesReconcileTask, TYPE } from './resources_reconcile_task';

const TASK_ID = `${TYPE}:1.0.0`;

const ROUTING_PIPELINE = '.slo-observability.sli.routing-v3';
const NOW = new Date('2026-12-10T10:00:00.000Z');

const createTaskInstance = (id: string = TASK_ID, state: Record<string, unknown> = {}) =>
  taskManagerMock.createTask({ id, taskType: TYPE, params: {}, state });

const createStartPlugins = (hasLicense: boolean = true) => {
  const taskManager = taskManagerMock.createStart();
  const licensing = licensingMock.createStart();
  licensing.getLicense.mockResolvedValue(
    licensingMock.createLicense({ license: { type: hasLicense ? 'platinum' : 'basic' } })
  );
  const plugins = { licensing, taskManager } as unknown as SLOPluginStartDependencies;
  return { plugins, taskManager };
};

const MIGRATED_STATE = { lastFullScanAt: NOW.getTime(), lastScanCandidates: 0 };

describe('ResourcesReconcileTask', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  let resourceInstallState: jest.Mocked<Pick<ResourceInstallState, 'reconcile'>>;
  let loggingSystem: ReturnType<typeof loggingSystemMock.create>;
  let task: ResourcesReconcileTask;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    resourceInstallState = { reconcile: jest.fn().mockResolvedValue(true) };
    loggingSystem = loggingSystemMock.create();
    const core = coreMock.createSetup();
    const clusterClient = elasticsearchServiceMock.createClusterClient();
    esClient = clusterClient.asInternalUser;
    const coreStart = coreMock.createStart();
    esClient.ingest.getPipeline.mockImplementation(
      async (params): Promise<Record<string, IngestPipeline>> =>
        params?.id === ROUTING_PIPELINE ? { [ROUTING_PIPELINE]: { processors: [] } } : {}
    );
    core.getStartServices.mockResolvedValue([
      { ...coreStart, elasticsearch: { ...coreStart.elasticsearch, client: clusterClient } },
      {},
      {},
    ]);

    task = new ResourcesReconcileTask({
      core,
      taskManager: taskManagerMock.createSetup(),
      logFactory: loggingSystem as unknown as LoggerFactory,
      resourceInstallState,
    });
  });

  describe('start', () => {
    it('schedules the task every hour', async () => {
      const { plugins, taskManager } = createStartPlugins();

      await task.start(plugins);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID, taskType: TYPE, schedule: { interval: '1h' } })
      );
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('does not schedule the task without a platinum license', async () => {
      const { plugins, taskManager } = createStartPlugins(false);

      await task.start(plugins);

      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('runTask', () => {
    beforeEach(async () => {
      await task.start(createStartPlugins().plugins);
    });

    it('deletes an outdated task instance', async () => {
      const result = await task.runTask(createTaskInstance(`${TYPE}:0.0.1`));

      expect(result).toEqual({ state: {}, shouldDeleteTask: true });
      expect(resourceInstallState.reconcile).not.toHaveBeenCalled();
    });

    it('reconciles the resources, then migrates the SLI pipelines', async () => {
      const result = await task.runTask(createTaskInstance());

      expect(resourceInstallState.reconcile).toHaveBeenCalledTimes(1);
      expect(esClient.ingest.getPipeline).toHaveBeenCalledWith(
        { id: '.slo-observability.sli.pipeline-*' },
        expect.anything()
      );
      expect(result).toEqual({ state: MIGRATED_STATE });
    });

    it('resumes the migration from the stored cursor', async () => {
      const cursor = '.slo-observability.sli.pipeline-a-1';

      const result = await task.runTask(createTaskInstance(TASK_ID, { cursor, other: 1 }));

      expect(result).toEqual({ state: MIGRATED_STATE });
    });

    it('keeps the migration state and warns when the migration fails', async () => {
      esClient.ingest.getPipeline.mockRejectedValue(new Error('boom'));
      const state = { cursor: '.slo-observability.sli.pipeline-a-1' };

      await expect(task.runTask(createTaskInstance(TASK_ID, state))).resolves.toEqual({ state });
      expect(loggingSystemMock.collect(loggingSystem).warn).toContainEqual([
        'Failed to migrate the SLI pipelines: boom',
      ]);
    });

    it('logs at debug and migrates when another process holds the lock', async () => {
      resourceInstallState.reconcile.mockResolvedValue(false);

      await expect(task.runTask(createTaskInstance())).resolves.toEqual({
        state: MIGRATED_STATE,
      });

      expect(loggingSystemMock.collect(loggingSystem).debug).toContainEqual([
        'SLO resources are being installed by another process',
      ]);
      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([]);
    });

    it('logs at debug without a warning when the run is cancelled', async () => {
      resourceInstallState.reconcile.mockRejectedValue(
        new EsErrors.RequestAbortedError('Request aborted')
      );

      await expect(task.runTask(createTaskInstance())).resolves.toEqual({ state: {} });

      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([]);
    });

    it('logs a warning and still migrates when the install fails', async () => {
      resourceInstallState.reconcile.mockRejectedValue(new Error('health data stream failed'));

      await expect(task.runTask(createTaskInstance())).resolves.toEqual({
        state: MIGRATED_STATE,
      });

      expect(loggingSystemMock.collect(loggingSystem).warn).toContainEqual([
        'Failed to reconcile SLO resources: health data stream failed',
      ]);
    });
  });
});
