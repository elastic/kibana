/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { SLIIndexRoundingScheduleFull, SLOResourcesNotInstalled } from '../../errors';
import type { RoundingSchedule } from '../sli_rounding_schedule/rounding_schedule';
import type { SLOGlobalSettingsRepository } from './slo_global_settings_repository';
import { updateGlobalSettings } from './update_global_settings';

const SAVED_AT = new Date('2026-11-24T12:00:00.000Z');
const CONVERGED_SCHEDULE: RoundingSchedule = [
  { from: null, rounding: 'M' },
  { from: '2026-11-25T00:00:00.000Z', rounding: 'd' },
];

describe('updateGlobalSettings', () => {
  let repository: jest.Mocked<
    Pick<SLOGlobalSettingsRepository, 'getRoundingState' | 'getWithInternal' | 'save'>
  >;
  let resourceInstallState: { runWithInstallLock: jest.Mock };
  let taskManager: { runSoon: jest.Mock };
  let logger: ReturnType<typeof loggerMock.create>;
  let applyRoundingSchedule: jest.Mock;
  let lockHeld: boolean;

  beforeEach(() => {
    repository = {
      getRoundingState: jest.fn().mockResolvedValue({
        requested: undefined,
        internal: {},
        version: undefined,
      }),
      getWithInternal: jest.fn().mockResolvedValue({ settings: {}, internal: {} }),
      save: jest.fn(),
    };
    taskManager = { runSoon: jest.fn().mockResolvedValue(undefined) };
    logger = loggerMock.create();
    lockHeld = false;
    applyRoundingSchedule = jest.fn().mockResolvedValue(CONVERGED_SCHEDULE);
    resourceInstallState = {
      runWithInstallLock: jest.fn(async (callback) => {
        lockHeld = true;
        try {
          return await callback(applyRoundingSchedule);
        } finally {
          lockHeld = false;
        }
      }),
    };
  });

  it('saves the SLI retention and returns the saved value as the effective setting', async () => {
    repository.save.mockResolvedValue({
      sliRetention: { enabled: true, periodDays: 200, updatedAt: SAVED_AT },
    });

    const response = await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      override: undefined,
      settings: { sliRetention: { enabled: true, periodDays: 200 } },
    });

    expect(repository.save).toHaveBeenCalledWith({
      sliRetention: { enabled: true, periodDays: 200 },
    });
    expect(response).toEqual({
      sliRetention: {
        enabled: true,
        periodDays: 200,
        updatedAt: SAVED_AT.toISOString(),
        effective: { enabled: true, periodDays: 200, source: 'settings' },
      },
      sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
    });
  });

  it('saves the SLI retention and keeps the kibana.yml override effective', async () => {
    repository.save.mockResolvedValue({
      sliRetention: { enabled: false, periodDays: 400, updatedAt: SAVED_AT },
    });

    const response = await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      override: { enabled: true, periodDays: 200 },
      settings: { sliRetention: { enabled: false, periodDays: 400 } },
    });

    expect(repository.save).toHaveBeenCalledWith({
      sliRetention: { enabled: false, periodDays: 400 },
    });
    expect(response).toEqual({
      sliRetention: {
        enabled: false,
        periodDays: 400,
        updatedAt: SAVED_AT.toISOString(),
        effective: { enabled: true, periodDays: 200, source: 'config' },
      },
      sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
    });
  });

  it('saves the SLI index rounding alone and returns every stored block', async () => {
    repository.save.mockResolvedValue({
      sliIndexRounding: { rounding: 'weekly', updatedAt: SAVED_AT },
    });
    repository.getWithInternal.mockResolvedValue({
      settings: { sliRetention: { enabled: true, periodDays: 200, updatedAt: SAVED_AT } },
      internal: {},
    });

    const response = await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      override: undefined,
      settings: { sliIndexRounding: { rounding: 'weekly' } },
    });

    expect(repository.save).toHaveBeenCalledWith({ sliIndexRounding: { rounding: 'weekly' } });
    expect(response).toEqual({
      sliRetention: {
        enabled: true,
        periodDays: 200,
        updatedAt: SAVED_AT.toISOString(),
        effective: { enabled: true, periodDays: 200, source: 'settings' },
      },
      sliIndexRounding: {
        rounding: 'weekly',
        source: 'settings',
        updatedAt: SAVED_AT.toISOString(),
        schedule: null,
      },
    });
  });

  it('returns the saved blocks when the stored settings cannot be read back', async () => {
    repository.save.mockResolvedValue({
      sliRetention: { enabled: true, periodDays: 400, updatedAt: SAVED_AT },
    });

    const response = await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      override: undefined,
      settings: { sliRetention: { enabled: true, periodDays: 400 } },
    });

    expect(response.sliRetention).toEqual({
      enabled: true,
      periodDays: 400,
      updatedAt: SAVED_AT.toISOString(),
      effective: { enabled: true, periodDays: 400, source: 'settings' },
    });
  });

  it('answers 200 with the schedule converged under the lock after the save', async () => {
    repository.save.mockImplementation(async () => {
      expect(lockHeld).toBe(true);
      return { sliIndexRounding: { rounding: 'daily', updatedAt: SAVED_AT } };
    });
    // The read after the convergence sees the schedule the installer stored.
    applyRoundingSchedule.mockImplementation(async () => {
      expect(lockHeld).toBe(true);
      repository.getWithInternal.mockResolvedValue({
        settings: { sliIndexRounding: { rounding: 'daily', updatedAt: SAVED_AT } },
        internal: { defaultRounding: 'M', roundingSchedule: CONVERGED_SCHEDULE },
      });
      return CONVERGED_SCHEDULE;
    });

    const response = await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      settings: { sliIndexRounding: { rounding: 'daily' } },
    });

    expect(repository.save.mock.invocationCallOrder[0]).toBeLessThan(
      applyRoundingSchedule.mock.invocationCallOrder[0]
    );
    expect(repository.getWithInternal.mock.invocationCallOrder[0]).toBeGreaterThan(
      applyRoundingSchedule.mock.invocationCallOrder[0]
    );
    expect(response.sliIndexRounding).toEqual({
      rounding: 'daily',
      source: 'settings',
      updatedAt: SAVED_AT.toISOString(),
      schedule: [
        { from: null, rounding: 'monthly' },
        { from: '2026-11-25T00:00:00.000Z', rounding: 'daily' },
      ],
    });
  });

  it('saves the SLI retention alone under the lock without touching the rounding schedule', async () => {
    repository.save.mockImplementation(async () => {
      expect(lockHeld).toBe(true);
      return { sliRetention: { enabled: true, periodDays: 200, updatedAt: SAVED_AT } };
    });

    await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      settings: { sliRetention: { enabled: true, periodDays: 200 } },
    });

    expect(resourceInstallState.runWithInstallLock).toHaveBeenCalledTimes(1);
    expect(applyRoundingSchedule).not.toHaveBeenCalled();
  });

  it('saves nothing and throws SLOResourcesNotInstalled when the lock wait times out', async () => {
    const timeout = new SLOResourcesNotInstalled(
      'SLO resources are being installed by another process'
    );
    resourceInstallState.runWithInstallLock.mockRejectedValue(timeout);

    await expect(
      updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      })
    ).rejects.toBe(timeout);

    expect(repository.save).not.toHaveBeenCalled();
    expect(repository.getWithInternal).not.toHaveBeenCalled();
  });

  it('fails when the rounding schedule cannot be converged after the save', async () => {
    const failure = new SLOResourcesNotInstalled(
      'SLO resources are not installed yet, try again later'
    );
    applyRoundingSchedule.mockRejectedValue(failure);

    await expect(
      updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      })
    ).rejects.toBe(failure);
    expect(repository.save).toHaveBeenCalled();
  });

  it('asks the reconcile task to run soon, after the lock is released, when the convergence fails', async () => {
    const failure = new SLOResourcesNotInstalled(
      'SLO resources are not installed yet, try again later'
    );
    applyRoundingSchedule.mockRejectedValue(failure);
    taskManager.runSoon.mockImplementation(async () => {
      expect(lockHeld).toBe(false);
    });

    await expect(
      updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      })
    ).rejects.toBe(failure);
    expect(taskManager.runSoon).toHaveBeenCalledWith('slo:resources-reconcile-task:1.0.0');
  });

  it('keeps the convergence error when the reconcile task cannot run soon', async () => {
    const failure = new SLOResourcesNotInstalled(
      'SLO resources are not installed yet, try again later'
    );
    applyRoundingSchedule.mockRejectedValue(failure);
    taskManager.runSoon.mockRejectedValue(new Error('task is already running'));

    await expect(
      updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      })
    ).rejects.toBe(failure);
  });

  it('does not ask the reconcile task to run on success or on a lock wait timeout', async () => {
    await updateGlobalSettings({
      repository,
      resourceInstallState,
      taskManager,
      logger,
      settings: { sliIndexRounding: { rounding: 'daily' } },
    });
    resourceInstallState.runWithInstallLock.mockRejectedValue(
      new SLOResourcesNotInstalled('SLO resources are being installed by another process')
    );
    await expect(
      updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      })
    ).rejects.toThrow();

    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  describe('when the SLI index rounding schedule is full', () => {
    const NOW = new Date('2026-12-10T10:00:00.000Z');
    // 100 segments, the last one in effect since 2026-12-01.
    const fullSchedule = (lastFrom = '2026-12-01T00:00:00.000Z'): RoundingSchedule =>
      Array.from({ length: 100 }, (_, index) => ({
        from:
          index === 0
            ? null
            : index === 99
              ? lastFrom
              : new Date(Date.UTC(2000, 0, index)).toISOString(),
        rounding: index % 2 === 0 ? 'M' : 'w',
      }));
    const withSchedule = (roundingSchedule: RoundingSchedule) =>
      repository.getRoundingState.mockResolvedValue({
        requested: 'weekly',
        internal: { defaultRounding: 'M', roundingSchedule },
        version: 'v1',
      });

    beforeEach(() => {
      jest.useFakeTimers({ now: NOW });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('saves nothing and throws SLIIndexRoundingScheduleFull when the rounding needs a new segment', async () => {
      repository.getRoundingState.mockImplementation(async () => {
        expect(lockHeld).toBe(true);
        return {
          requested: 'weekly',
          internal: { defaultRounding: 'M', roundingSchedule: fullSchedule() },
          version: 'v1',
        };
      });

      await expect(
        updateGlobalSettings({
          repository,
          resourceInstallState,
          taskManager,
          logger,
          settings: { sliIndexRounding: { rounding: 'daily' } },
        })
      ).rejects.toEqual(
        new SLIIndexRoundingScheduleFull(
          'The SLI index rounding schedule is full, the rounding cannot change'
        )
      );
      expect(repository.save).not.toHaveBeenCalled();
      expect(applyRoundingSchedule).not.toHaveBeenCalled();
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('saves the rounding the last segment already applies', async () => {
      withSchedule(fullSchedule());

      await updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'weekly' } },
      });

      expect(repository.save).toHaveBeenCalled();
    });

    it('saves a rounding that changes a pending segment in place', async () => {
      withSchedule(fullSchedule('2026-12-11T00:00:00.000Z'));

      await updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      });

      expect(repository.save).toHaveBeenCalled();
      expect(applyRoundingSchedule).toHaveBeenCalledWith(NOW);
    });
  });

  it('saves a rounding that needs a new segment when the schedule has room', async () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    jest.useFakeTimers({ now });
    repository.getRoundingState.mockResolvedValue({
      requested: 'weekly',
      internal: {
        defaultRounding: 'M',
        roundingSchedule: Array.from({ length: 99 }, (_, index) => ({
          from: index === 0 ? null : new Date(Date.UTC(2000, 0, index)).toISOString(),
          rounding: index % 2 === 0 ? ('M' as const) : ('w' as const),
        })),
      },
      version: 'v1',
    });

    try {
      await updateGlobalSettings({
        repository,
        resourceInstallState,
        taskManager,
        logger,
        settings: { sliIndexRounding: { rounding: 'daily' } },
      });
    } finally {
      jest.useRealTimers();
    }

    expect(repository.save).toHaveBeenCalled();
    expect(applyRoundingSchedule).toHaveBeenCalledWith(now);
  });

  it('runs concurrent updates one after the other under the lock', async () => {
    // A lock that admits one holder at a time, like the lock manager across Kibana nodes.
    let queue: Promise<unknown> = Promise.resolve();
    resourceInstallState.runWithInstallLock.mockImplementation((callback) => {
      const run = queue.then(async () => {
        lockHeld = true;
        try {
          return await callback(applyRoundingSchedule);
        } finally {
          lockHeld = false;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    });
    const events: string[] = [];
    repository.save.mockImplementation(async ({ sliIndexRounding }) => {
      events.push(`save ${sliIndexRounding?.rounding}`);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return {};
    });
    applyRoundingSchedule.mockImplementation(async () => {
      events.push('converge');
      return CONVERGED_SCHEDULE;
    });

    await Promise.all(
      (['daily', 'weekly'] as const).map((rounding) =>
        updateGlobalSettings({
          repository,
          resourceInstallState,
          taskManager,
          logger,
          settings: { sliIndexRounding: { rounding } },
        })
      )
    );

    expect(events).toEqual(['save daily', 'converge', 'save weekly', 'converge']);
  });
});
