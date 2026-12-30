/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  TaskStatus,
  type ConcreteTaskInstance,
  type RunContext,
} from '@kbn/task-manager-plugin/server';
import { LockAcquisitionError } from '@kbn/lock-manager';
import { DocumentationProduct, ResourceTypes } from '@kbn/product-doc-common';
import type { InternalServices } from '../types';
import {
  registerInstallAllTaskDefinition,
  scheduleInstallAllTask,
  getInstallAllTaskStatus,
  INSTALL_ALL_TASK_TYPE,
} from './install_all';
import { PRODUCT_DOC_INSTALL_LOCK_ID } from '../services/install_lock';

const allProducts = Object.values(DocumentationProduct);
const requestedAt = '2026-09-17T10:00:00.000Z';
const since = new Date(requestedAt);
const task = (fields: Partial<ConcreteTaskInstance>) => fields as ConcreteTaskInstance;

describe('InstallAll task', () => {
  let installProductIfNeeded: jest.Mock;
  let ensureOpenApiSpecUpToDate: jest.Mock;
  let wasUninstalledSince: jest.Mock;
  let getRepositoryVersion: jest.Mock;
  let withLock: jest.Mock;
  let controller: AbortController;
  let logger: ReturnType<typeof loggerMock.create>;
  let taskManagerStart: ReturnType<typeof taskManagerMock.createStart>;
  let runTaskWith: (
    params: Record<string, unknown>,
    state?: Record<string, unknown>
  ) => Promise<unknown>;
  let runTask: () => Promise<unknown>;

  beforeEach(() => {
    controller = new AbortController();
    installProductIfNeeded = jest.fn().mockResolvedValue(true);
    ensureOpenApiSpecUpToDate = jest.fn().mockResolvedValue(undefined);
    wasUninstalledSince = jest.fn().mockResolvedValue(false);
    withLock = jest.fn((_lockId: string, callback: () => Promise<void>) => callback());
    getRepositoryVersion = jest.fn().mockResolvedValue(undefined);
    logger = loggerMock.create();
    taskManagerStart = taskManagerMock.createStart();
    taskManagerStart.get.mockResolvedValue(task({ id: 'install-task', state: {} }));
    const taskManager = taskManagerMock.createSetup();
    registerInstallAllTaskDefinition({
      taskManager,
      lockManager: { withLock },
      getServices: () =>
        ({
          logger,
          taskManager: taskManagerStart,
          packageInstaller: {
            installProductIfNeeded,
            ensureOpenApiSpecUpToDate,
            wasUninstalledSince,
            getRepositoryVersion,
          },
        }) as unknown as InternalServices,
    });
    const definition = taskManager.registerTaskDefinitions.mock.calls[0][0][INSTALL_ALL_TASK_TYPE];
    runTaskWith = (params, state = {}) =>
      definition
        .createTaskRunner({
          taskInstance: { id: 'install-task', params, state },
          signal: controller.signal,
        } as unknown as RunContext)
        .run();
    runTask = () => runTaskWith({ inferenceId: '.elser', requestedAt });
  });

  it('installs every product and then the OpenAPI spec under the shared install lock', async () => {
    const result = await runTask();

    expect(withLock).toHaveBeenCalledWith(
      PRODUCT_DOC_INSTALL_LOCK_ID,
      expect.any(Function),
      expect.objectContaining({ metadata: expect.objectContaining({ inferenceId: '.elser' }) })
    );
    expect(installProductIfNeeded.mock.calls.map(([{ productName }]) => productName)).toEqual(
      allProducts
    );
    expect(installProductIfNeeded).toHaveBeenCalledWith({
      productName: allProducts[0],
      inferenceId: '.elser',
      since,
    });
    expect(ensureOpenApiSpecUpToDate).toHaveBeenCalledTimes(1);
    expect(ensureOpenApiSpecUpToDate).toHaveBeenCalledWith({
      inferenceId: '.elser',
      since,
      signal: controller.signal,
    });
    expect(ensureOpenApiSpecUpToDate.mock.invocationCallOrder[0]).toBeGreaterThan(
      installProductIfNeeded.mock.invocationCallOrder[allProducts.length - 1]
    );
    expect(result).toEqual({ state: {} });
  });

  it('checks each resource for a later uninstall before installing it', async () => {
    await runTask();

    expect(wasUninstalledSince.mock.calls.map(([params]) => params)).toEqual([
      ...allProducts.map(() => ({
        inferenceId: '.elser',
        since,
        resourceType: ResourceTypes.productDoc,
      })),
      { inferenceId: '.elser', since, resourceType: ResourceTypes.openapiSpec },
    ]);
  });

  it('skips only the spec after a later OpenAPI uninstall', async () => {
    wasUninstalledSince.mockImplementation(
      async ({ resourceType }) => resourceType === ResourceTypes.openapiSpec
    );

    await runTask();

    expect(installProductIfNeeded).toHaveBeenCalledTimes(allProducts.length);
    expect(ensureOpenApiSpecUpToDate).not.toHaveBeenCalled();
  });

  it('checks the spec even when a previous attempt already installed every product', async () => {
    installProductIfNeeded.mockResolvedValue(false);
    const inferenceId = '.jina-embeddings-v5-text-small';

    await runTaskWith({ inferenceId, requestedAt });

    expect(ensureOpenApiSpecUpToDate).toHaveBeenCalledWith({
      inferenceId,
      since,
      signal: controller.signal,
    });
  });

  it('does not fail the product documentation install when the spec fails', async () => {
    ensureOpenApiSpecUpToDate.mockRejectedValue(new Error('download failed'));

    await expect(runTask()).resolves.toEqual({ state: {} });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('download failed'));
  });

  it.each([1, allProducts.length])(
    'retries instead of completing when aborted during product %i',
    async (abortAt) => {
      installProductIfNeeded.mockImplementation(async ({ productName }) => {
        if (productName === allProducts[abortAt - 1]) {
          controller.abort();
        }
        return true;
      });

      await expect(runTask()).rejects.toThrow('Product documentation install aborted');
      expect(installProductIfNeeded).toHaveBeenCalledTimes(abortAt);
      expect(ensureOpenApiSpecUpToDate).not.toHaveBeenCalled();
    }
  );

  it('retries an interrupted OpenAPI install instead of swallowing the cancellation', async () => {
    ensureOpenApiSpecUpToDate.mockImplementationOnce(async ({ signal }) => {
      controller.abort();
      signal.throwIfAborted();
    });

    await expect(runTask()).rejects.toThrow('Product documentation install aborted');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('stops installing once an uninstall requested after this install took effect', async () => {
    wasUninstalledSince.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const result = await runTask();

    expect(installProductIfNeeded).toHaveBeenCalledTimes(1);
    expect(ensureOpenApiSpecUpToDate).not.toHaveBeenCalled();
    expect(result).toEqual({ state: {} });
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('superseded'));
  });

  it('propagates failures so Task Manager retries with the same request time', async () => {
    installProductIfNeeded.mockRejectedValueOnce(new Error('boom'));

    await expect(runTask()).rejects.toThrow('boom');
    expect(installProductIfNeeded).toHaveBeenCalledTimes(1);
    expect(ensureOpenApiSpecUpToDate).not.toHaveBeenCalled();
  });

  it('propagates status read failures instead of treating them as an uninstall', async () => {
    wasUninstalledSince.mockRejectedValue(new Error('es unavailable'));

    await expect(runTask()).rejects.toThrow('es unavailable');
    expect(installProductIfNeeded).not.toHaveBeenCalled();
  });

  it('defers the run without installing when another install holds the lock', async () => {
    withLock.mockRejectedValue(new LockAcquisitionError('held'));

    const result = await runTask();

    expect(installProductIfNeeded).not.toHaveBeenCalled();
    expect(result).toEqual({ state: {}, runAt: expect.any(Date) });
  });

  it('defers a recent request made against a newer repository than this node has, keeping the state', async () => {
    getRepositoryVersion.mockResolvedValue('2026-10-12T20:25:34.000Z');

    const result = await runTaskWith(
      {
        inferenceId: '.elser',
        requestedAt: new Date().toISOString(),
        repositoryVersion: '2026-11-01T00:00:00.000Z',
      },
      { superseded: false }
    );

    expect(installProductIfNeeded).not.toHaveBeenCalled();
    expect(withLock).not.toHaveBeenCalled();
    expect(result).toEqual({ state: { superseded: false }, runAt: expect.any(Date) });
  });

  it('completes without installing when it was marked superseded', async () => {
    taskManagerStart.get.mockResolvedValue(
      task({ id: 'install-task', state: { superseded: true } })
    );

    const result = await runTaskWith(
      { inferenceId: '.elser', requestedAt, repositoryVersion: '2026-10-12T20:25:34.000Z' },
      { superseded: true }
    );

    expect(installProductIfNeeded).not.toHaveBeenCalled();
    expect(result).toEqual({ state: { superseded: true } });
  });
});

describe('scheduleInstallAllTask', () => {
  const pendingQuery = (statuses: TaskStatus[]) =>
    expect.objectContaining({
      query: {
        bool: {
          filter: [
            { term: { 'task.taskType': INSTALL_ALL_TASK_TYPE } },
            { term: { 'task.scope': 'productDoc:inference:default' } },
            { terms: { 'task.status': statuses } },
          ],
        },
      },
    });

  it('schedules a new task instance carrying the request time and inference scope', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    taskManager.schedule.mockResolvedValue(task({ id: 'install-task-1' }));
    const before = Date.now();

    const taskId = await scheduleInstallAllTask({
      taskManager,
      logger: loggerMock.create(),
      inferenceId: '.elser',
    });

    expect(taskId).toBe('install-task-1');
    expect(taskManager.schedule).toHaveBeenCalledWith({
      taskType: INSTALL_ALL_TASK_TYPE,
      params: { inferenceId: '.elser', requestedAt: expect.any(String) },
      state: {},
      scope: ['productDoc', 'productDoc:inference:default'],
    });
    const { requestedAt: stamped } = taskManager.schedule.mock.calls[0][0].params as {
      requestedAt: string;
    };
    expect(new Date(stamped).getTime()).toBeGreaterThanOrEqual(before);
    expect(taskManager.bulkRemove).not.toHaveBeenCalled();
  });

  it('reuses a pending install for the same inference id instead of installing twice', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch.mockResolvedValue({
      docs: [task({ id: 'install-task-1', status: TaskStatus.Running })],
      versionMap: new Map(),
    });

    const taskId = await scheduleInstallAllTask({
      taskManager,
      logger: loggerMock.create(),
      inferenceId: '.elser',
    });

    expect(taskId).toBe('install-task-1');
    expect(taskManager.fetch).toHaveBeenCalledWith(
      pendingQuery([TaskStatus.Idle, TaskStatus.Claiming, TaskStatus.Running])
    );
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('schedules a new task for a forced request even when one is pending', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    taskManager.schedule.mockResolvedValue(task({ id: 'install-task-2' }));

    await scheduleInstallAllTask({
      taskManager,
      logger: loggerMock.create(),
      inferenceId: '.elser',
      force: true,
    });

    // only the failed-task cleanup lookup, no pending lookup
    expect(taskManager.fetch).toHaveBeenCalledTimes(1);
    expect(taskManager.fetch).toHaveBeenCalledWith(pendingQuery([TaskStatus.Failed]));
    expect(taskManager.schedule).toHaveBeenCalledTimes(1);
  });

  it('removes failed tasks of earlier requests before scheduling', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch
      .mockResolvedValueOnce({ docs: [], versionMap: new Map() }) // pending
      .mockResolvedValueOnce({
        docs: [task({ id: 'failed-1', status: TaskStatus.Failed })],
        versionMap: new Map(),
      });
    taskManager.schedule.mockResolvedValue(task({ id: 'install-task-3' }));

    await scheduleInstallAllTask({
      taskManager,
      logger: loggerMock.create(),
      inferenceId: '.elser',
    });

    expect(taskManager.bulkRemove).toHaveBeenCalledWith(['failed-1']);
    expect(taskManager.bulkRemove.mock.invocationCallOrder[0]).toBeLessThan(
      taskManager.schedule.mock.invocationCallOrder[0]
    );
  });

  it('scopes tasks of non-default inference ids by inference id', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    taskManager.schedule.mockResolvedValue(task({ id: 'install-task-4' }));

    await scheduleInstallAllTask({
      taskManager,
      logger: loggerMock.create(),
      inferenceId: '.multilingual-e5-small',
    });

    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: ['productDoc', 'productDoc:inference:.multilingual-e5-small'],
      })
    );
  });
});

describe('getInstallAllTaskStatus', () => {
  it.each([
    ['pending', [task({ status: TaskStatus.Running })]],
    ['pending', [task({ status: TaskStatus.Failed }), task({ status: TaskStatus.Idle })]],
    ['failed', [task({ status: TaskStatus.Failed })]],
    ['none', []],
  ])('reports %s', async (expected, docs) => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch.mockResolvedValue({ docs, versionMap: new Map() });

    await expect(getInstallAllTaskStatus({ taskManager, inferenceId: '.elser' })).resolves.toBe(
      expected
    );
  });
});
