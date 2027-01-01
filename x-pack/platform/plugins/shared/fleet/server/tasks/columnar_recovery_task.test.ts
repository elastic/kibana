/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LockAcquisitionError, type LockManagerService } from '@kbn/lock-manager';
import { isUnrecoverableError } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';

import { PackageReinstallRequiredError } from '../errors';
import { appContextService } from '../services/app_context';
import { getInstallationObject } from '../services/epm/packages/get';
import { setLogsdbColumnarChoice } from '../services/epm/packages/update_logsdb_columnar';

import { registerColumnarRecovery, scheduleColumnarRecovery } from './columnar_recovery_task';

jest.mock('../services/app_context');
jest.mock('../services/epm/packages/get');
jest.mock('../services/epm/packages/update_logsdb_columnar');

const params = { spaceId: 'space-a', pkgName: 'apache', version: '4.0.0', startedAt: 't1' };
type InstalledPackage = NonNullable<Awaited<ReturnType<typeof getInstallationObject>>>;
const record = (extra: Partial<InstalledPackage['attributes']> = {}) =>
  ({
    attributes: {
      version: params.version,
      install_started_at: params.startedAt,
      install_status: 'installed',
      logsdb_columnar_enabled: true,
      ...extra,
    },
  }) as InstalledPackage;

const runner = (signal = new AbortController().signal) => {
  const manager = taskManagerMock.createSetup();
  registerColumnarRecovery(manager);
  const task = manager.registerTaskDefinitions.mock.calls[0][0]['fleet:reconcile_columnar_writers'];
  return task.createTaskRunner(
    taskManagerMock.createRunContext({
      taskInstance: taskManagerMock.createTask({ params }),
      signal,
    })
  );
};
const read = jest.mocked(getInstallationObject);
const locks = jest.createMockFromModule<typeof import('@kbn/lock-manager')>('@kbn/lock-manager');
const lockManager: jest.Mocked<LockManagerService> = jest.mocked(
  Object.create(locks.LockManagerService.prototype)
);
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(appContextService.getLockManagerService).mockReturnValue(lockManager);
  lockManager.withLock.mockImplementation(async (_, run) => run());
  read.mockResolvedValue(record());
});

it('enqueues installation identity without a stale Boolean', async () => {
  const manager = taskManagerMock.createStart();
  await scheduleColumnarRecovery(manager, params);
  expect(manager.ensureScheduled).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: ['fleet'],
      params,
      taskType: 'fleet:reconcile_columnar_writers',
    })
  );
});
it.each([true, false, undefined])(
  'uses the current saved choice %s without writing it',
  async (saved) => {
    read.mockResolvedValue(record({ logsdb_columnar_enabled: saved }));
    await runner().run();
    expect(appContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalledWith('space-a');
    expect(setLogsdbColumnarChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: saved === true,
        reconcileOnly: true,
        pkgName: 'apache',
      })
    );
  }
);
it.each([undefined, record({ version: '4.0.1' }), record({ install_started_at: 't2' })])(
  'ignores removal, replacement and upgrade',
  async (next) => {
    read.mockResolvedValue(next);
    await runner().run();
    expect(setLogsdbColumnarChoice).not.toHaveBeenCalled();
  }
);
it('requests another attempt if a concurrent change wins', async () => {
  read
    .mockResolvedValueOnce(record())
    .mockResolvedValueOnce(record({ logsdb_columnar_enabled: false }));
  await expect(runner().run()).rejects.toThrow('changed during reconciliation');
});
it('propagates a read failure to Task Manager', async () => {
  read.mockRejectedValueOnce(new Error('unavailable'));
  await expect(runner().run()).rejects.toThrow('unavailable');
  expect(setLogsdbColumnarChoice).not.toHaveBeenCalled();
});
it('does not retry an installation that already failed', async () => {
  read.mockResolvedValue(record({ install_status: 'install_failed' }));
  const failure = await runner()
    .run()
    .catch((err) => err);
  expect(failure).toBeInstanceOf(PackageReinstallRequiredError);
  expect(isUnrecoverableError(failure)).toBe(true);
  expect(setLogsdbColumnarChoice).not.toHaveBeenCalled();
});

it('does not retry a missing template that requires reinstalling', async () => {
  const failure = new PackageReinstallRequiredError('missing template', 409);
  jest.mocked(setLogsdbColumnarChoice).mockRejectedValueOnce(failure);
  await expect(runner().run()).rejects.toBe(failure);
  expect(isUnrecoverableError(failure)).toBe(true);
});

it('propagates failed repairs for retry', async () => {
  const failure = new Error('repair failed');
  jest.mocked(setLogsdbColumnarChoice).mockRejectedValueOnce(failure);
  await expect(runner().run()).rejects.toBe(failure);
  expect(isUnrecoverableError(failure)).toBe(false);
});
it('stops before repair when cancelled', async () => {
  const ctl = new AbortController();
  ctl.abort();
  await expect(runner(ctl.signal).run()).rejects.toThrow();
  expect(setLogsdbColumnarChoice).not.toHaveBeenCalled();
});
it('never changes templates for a pending install', async () => {
  read.mockResolvedValue(record({ install_status: 'installing' }));
  await expect(runner().run()).rejects.toThrow('not settled');
  expect(setLogsdbColumnarChoice).not.toHaveBeenCalled();
});

it.each<[string, InstalledPackage | undefined]>([
  ['uninstall', undefined],
  ['upgrade', record({ version: '4.1.0' })],
  ['reinstall', record({ install_started_at: 't2' })],
  ['pending installation', record({ install_status: 'installing' })],
  ['newer preference', record({ logsdb_columnar_enabled: false })],
])('refuses a stale repair before any mutation after %s', async (_, latest) => {
  const write = jest.fn();
  read.mockResolvedValueOnce(record()).mockResolvedValueOnce(latest);
  jest
    .mocked(setLogsdbColumnarChoice)
    .mockImplementationOnce(async ({ beforeMutation, installation }) => {
      if (!beforeMutation || !installation) throw new Error('missing worker guard');
      await beforeMutation(installation.attributes, { persistsChoice: false });
      write();
      return { changed: false };
    });
  await expect(runner().run()).rejects.toThrow('changed during reconciliation');
  expect(write).not.toHaveBeenCalled();
});

it('stops if cancellation arrives while reading the current installation', async () => {
  const ctl = new AbortController();
  read.mockResolvedValueOnce(record()).mockImplementationOnce(async () => {
    ctl.abort();
    return record();
  });
  jest
    .mocked(setLogsdbColumnarChoice)
    .mockImplementationOnce(async ({ beforeMutation, installation }) => {
      if (!beforeMutation || !installation) throw new Error('missing worker guard');
      await beforeMutation(installation.attributes, { persistsChoice: false });
      return { changed: false };
    });
  await expect(runner(ctl.signal).run()).rejects.toMatchObject({ name: 'AbortError' });
});

it('retries without touching assets while the original request still holds the package lock', async () => {
  lockManager.withLock.mockRejectedValueOnce(new LockAcquisitionError('busy'));
  await expect(runner().run()).rejects.toThrow('in progress');
  expect(lockManager.withLock).toHaveBeenCalledWith('fleet:columnar:apache', expect.any(Function));
  expect(read).not.toHaveBeenCalled();
  expect(setLogsdbColumnarChoice).not.toHaveBeenCalled();
});
