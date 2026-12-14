/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  MOBILE_REQUESTS_TASK_ID,
  MOBILE_REQUESTS_VERSION,
  MOBILE_SESSIONS_TASK_ID,
  MOBILE_SESSIONS_VERSION,
  SESSIONS_LOOKBACK_DAYS,
  SESSIONS_RETENTION_TASK_ID,
  SESSIONS_TASK_ID,
  SESSIONS_VERSION,
  type SessionsRunError,
  type SessionsStatus,
  type SessionsStatusResponse,
} from '../../../common/sessions';
import { BROWSER_SESSIONS_PLATFORM } from './sessions_platforms';
import {
  getSessionsStatus,
  getSessionsStatusResponse,
  retentionTaskNeedsSetUp,
  sessionsTurnedOff,
} from './sessions_status';
import type { SessionsTaskState } from './sessions_task';

type TaskUserScope = NonNullable<ConcreteTaskInstance['userScope']>;

const NOW = Date.parse('2026-11-10T12:00:00.000Z');
const settings = { frequency: '1m', concurrency: 2, retention: { enabled: false, periodDays: 30 } };
const platform = BROWSER_SESSIONS_PLATFORM;
const secondsAgo = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

const userScope: TaskUserScope = {
  apiKeyId: 'key-1',
  apiKeyCreatedByUser: false,
  userName: 'ana',
};

/** Caught up, current, and 90 seconds behind: within the lag threshold of a 1m frequency. */
const healthyState: SessionsTaskState = {
  version: SESSIONS_VERSION,
  checkpoint: secondsAgo(90),
  windowMs: 60 * 60 * 1000,
  caughtUp: true,
  lastRunAt: secondsAgo(30),
  lastSuccessAt: secondsAgo(30),
  lastError: null,
  apiKeyInvalid: false,
};

const MISSING: SessionsStatus = {
  installed: false,
  disabled: false,
  health: 'missing',
  installedVersion: null,
  currentVersion: SESSIONS_VERSION,
  rebuilding: false,
  apiKeyInvalid: false,
  lagSeconds: null,
  summarizedUntil: null,
  summarizedFrom: null,
  lastRunAt: null,
  lastSuccessAt: null,
  lastWriteAt: null,
  lastError: null,
  retentionError: null,
  enabledBy: null,
  retentionDays: SESSIONS_LOOKBACK_DAYS,
  canEnable: false,
  autoEnable: false,
  canManage: false,
  setUpBlocker: null,
};

describe('getSessionsStatus', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;

  const mockTask = (state: SessionsTaskState, overrides: Partial<ConcreteTaskInstance> = {}) =>
    taskManager.get.mockResolvedValue(
      taskManagerMock.createTask({ id: SESSIONS_TASK_ID, state, userScope, ...overrides })
    );

  /** The status as a user who can set sessions up reads it, with the details. */
  const statusOf = (
    state: SessionsTaskState,
    {
      frequency,
      canManage = true,
      retentionError,
    }: { frequency?: string; canManage?: boolean; retentionError?: SessionsRunError | null } = {}
  ) => {
    mockTask(state);
    return getSessionsStatus({
      platform,
      taskManager,
      settings: { ...settings, ...(frequency ? { frequency } : {}) },
      canManage,
      now: NOW,
      retentionError,
    });
  };

  // What readers compare a range against to tell whether the summaries still answer for it.
  describe('how far back the sessions are kept', () => {
    const daysOf = async (summariesFrom: string | null) => {
      mockTask({ ...healthyState, summariesFrom });
      const { retentionDays } = await getSessionsStatus({
        platform,
        taskManager,
        settings,
        now: NOW,
      });
      return retentionDays;
    };

    it('is the lookback while no week has been dropped', async () => {
      const old = new Date(NOW - 60 * 24 * 60 * 60 * 1000).toISOString();

      expect(await daysOf(old)).toBe(SESSIONS_LOOKBACK_DAYS);
    });

    it('is the lookback when the task has no week to go by', async () => {
      expect(await daysOf(null)).toBe(SESSIONS_LOOKBACK_DAYS);
    });

    // From the weeks the task found, so a period raised again reaches no further than they do.
    it('follows the oldest week once the ones before it have gone', async () => {
      const week = new Date(NOW - 8 * 24 * 60 * 60 * 1000).toISOString();

      expect(await daysOf(week)).toBe(7);
    });
  });

  beforeEach(() => {
    taskManager = taskManagerMock.createStart();
  });

  describe('missing', () => {
    it('is missing without Task Manager, which builds the sessions', async () => {
      expect(
        await getSessionsStatus({ platform, taskManager: undefined, settings, now: NOW })
      ).toEqual(MISSING);
    });

    it('is missing until the summaries task is scheduled', async () => {
      taskManager.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', SESSIONS_TASK_ID)
      );

      expect(await getSessionsStatus({ platform, taskManager, settings, now: NOW })).toEqual(
        MISSING
      );
      expect(taskManager.get).toHaveBeenCalledWith(SESSIONS_TASK_ID);
    });

    it('tells a manager they manage sessions before they are set up', async () => {
      expect(
        await getSessionsStatus({
          platform,
          taskManager: undefined,
          settings,
          canManage: true,
          now: NOW,
        })
      ).toEqual({ ...MISSING, canManage: true });
    });

    it('rethrows other errors reading the task', async () => {
      taskManager.get.mockRejectedValue(new Error('no shards available'));

      await expect(
        getSessionsStatus({ platform, taskManager, settings, now: NOW })
      ).rejects.toThrow('no shards available');
    });
  });

  it('reports sessions that were turned off, neither rebuilding nor failing', async () => {
    mockTask(
      {
        ...healthyState,
        caughtUp: false,
        apiKeyInvalid: true,
        lastError: { message: 'x', at: secondsAgo(30) },
      },
      { enabled: false }
    );

    expect(
      await getSessionsStatus({ platform, taskManager, settings, canManage: true, now: NOW })
    ).toEqual({
      ...MISSING,
      installed: true,
      disabled: true,
      health: 'disabled',
      installedVersion: SESSIONS_VERSION,
      lagSeconds: 90,
      summarizedUntil: healthyState.checkpoint,
      summarizedFrom: null,
      lastRunAt: healthyState.lastRunAt,
      lastSuccessAt: healthyState.lastSuccessAt,
      enabledBy: 'ana',
      canManage: true,
    });
  });

  // The Network tab bounds its coverage by it, as a range before it has no summaries.
  it('reports where the summaries start, from the task state', async () => {
    const from = secondsAgo(3600);
    expect((await statusOf({ ...healthyState, summarizedFrom: from })).summarizedFrom).toBe(from);
  });

  it('reports healthy, caught-up summaries and who enabled them', async () => {
    expect(await statusOf(healthyState)).toEqual({
      installed: true,
      disabled: false,
      health: 'healthy',
      installedVersion: SESSIONS_VERSION,
      currentVersion: SESSIONS_VERSION,
      rebuilding: false,
      apiKeyInvalid: false,
      lagSeconds: 90,
      summarizedUntil: healthyState.checkpoint,
      lastRunAt: healthyState.lastRunAt,
      lastSuccessAt: healthyState.lastSuccessAt,
      lastWriteAt: null,
      lastError: null,
      retentionError: null,
      enabledBy: 'ana',
      retentionDays: SESSIONS_LOOKBACK_DAYS,
      canEnable: false,
      autoEnable: false,
      canManage: true,
      setUpBlocker: null,
    });
  });

  it('reports a task that has not run yet as rebuilding, with no lag', async () => {
    expect(await statusOf({})).toEqual(
      expect.objectContaining({
        installed: true,
        health: 'healthy',
        installedVersion: null,
        rebuilding: true,
        lagSeconds: null,
        summarizedUntil: null,
        summarizedFrom: null,
        lastRunAt: null,
        lastSuccessAt: null,
      })
    );
  });

  describe('rebuilding', () => {
    it.each([
      ['has not caught up yet', { ...healthyState, caughtUp: false }],
      ['wrote another version', { ...healthyState, version: SESSIONS_VERSION - 1 }],
    ])('is rebuilding while the task %s', async (_name, state) => {
      expect((await statusOf(state)).rebuilding).toBe(true);
    });

    it('is not lagging while rebuilding, however far behind', async () => {
      const status = await statusOf({
        ...healthyState,
        caughtUp: false,
        checkpoint: secondsAgo(10 * 24 * 60 * 60),
      });

      expect(status).toEqual(
        expect.objectContaining({ health: 'healthy', rebuilding: true, lagSeconds: 864_000 })
      );
    });
  });

  describe('lag', () => {
    it('is the time since the checkpoint, never below zero', async () => {
      expect((await statusOf({ ...healthyState, checkpoint: secondsAgo(-30) })).lagSeconds).toBe(0);
    });

    it('lags past three missed runs and the ingest watermark, and at least five minutes', async () => {
      // A 1m frequency lags past 3 * 60 + 180 = 360s: the browser task waits up to 3 minutes for a
      // lagging pipeline.
      expect((await statusOf({ ...healthyState, checkpoint: secondsAgo(360) })).health).toBe(
        'healthy'
      );
      expect((await statusOf({ ...healthyState, checkpoint: secondsAgo(361) })).health).toBe(
        'lagging'
      );
      const status = await statusOf({ ...healthyState, checkpoint: secondsAgo(15 * 60) });
      expect(status).toEqual(
        expect.objectContaining({
          health: 'lagging',
          lagSeconds: 900,
        })
      );
    });

    it('allows more lag for a longer frequency', async () => {
      // A 5m frequency lags past 3 * 300 + 180 = 1080s.
      expect(
        (await statusOf({ ...healthyState, checkpoint: secondsAgo(1080) }, { frequency: '5m' }))
          .health
      ).toBe('healthy');
      expect(
        (await statusOf({ ...healthyState, checkpoint: secondsAgo(1081) }, { frequency: '5m' }))
          .health
      ).toBe('lagging');
    });
  });

  describe('degraded', () => {
    it('is degraded when Elasticsearch rejected the API key', async () => {
      const status = await statusOf({ ...healthyState, apiKeyInvalid: true });

      expect(status).toEqual(
        expect.objectContaining({ health: 'degraded', apiKeyInvalid: true, enabledBy: 'ana' })
      );
      expect(status.apiKeyInvalid).toBe(true);
    });

    it('is degraded when the rejected key is the one the task has', async () => {
      const status = await statusOf({
        ...healthyState,
        apiKeyInvalid: true,
        failedApiKeyId: 'key-1',
        lastError: { message: 'security_exception', at: secondsAgo(30) },
      });

      expect(status).toEqual(expect.objectContaining({ health: 'degraded', apiKeyInvalid: true }));
    });

    it('is not degraded by a key that enabling sessions again has replaced', async () => {
      const status = await statusOf({
        ...healthyState,
        apiKeyInvalid: true,
        failedApiKeyId: 'key-0',
        lastError: { message: 'security_exception', at: secondsAgo(30) },
      });

      expect(status).toEqual(
        expect.objectContaining({ health: 'healthy', apiKeyInvalid: false, lastError: null })
      );
    });

    it('is degraded when the task has no API key', async () => {
      mockTask(healthyState, { userScope: undefined });

      const status = await getSessionsStatus({
        platform,
        taskManager,
        settings,
        canManage: true,
        now: NOW,
      });

      expect(status).toEqual(
        expect.objectContaining({ health: 'degraded', apiKeyInvalid: true, enabledBy: null })
      );
    });

    it('is degraded with the error of the last run', async () => {
      const lastError = { message: 'esql timed out', at: secondsAgo(30) };

      expect(await statusOf({ ...healthyState, lastError })).toEqual(
        expect.objectContaining({
          health: 'degraded',
          lastError,
        })
      );
    });

    it('explains an invalid API key before the error it caused, and before lag', async () => {
      const status = await statusOf({
        ...healthyState,
        apiKeyInvalid: true,
        lastError: { message: 'security_exception', at: secondsAgo(30) },
        checkpoint: secondsAgo(60 * 60),
      });

      expect(status.health).toBe('degraded');
      expect(status.apiKeyInvalid).toBe(true);
      expect(status.health).toBe('degraded');
      // Both are reported; which one the user is asked to act on is the tab's call.
      expect(status.lastError?.message).toBe('security_exception');
    });

    it('reports a failing run before lag', async () => {
      const status = await statusOf({
        ...healthyState,
        lastError: { message: 'esql timed out', at: secondsAgo(30) },
        checkpoint: secondsAgo(60 * 60),
      });

      expect(status).toEqual(expect.objectContaining({ health: 'degraded', lagSeconds: 3600 }));
    });
  });

  describe('without the details, for users who cannot set sessions up', () => {
    it('hides who enabled sessions', async () => {
      expect((await statusOf(healthyState, { canManage: false })).enabledBy).toBeNull();
    });

    it('says the last run failed, but not why', async () => {
      const at = secondsAgo(30);
      const status = await statusOf(
        {
          ...healthyState,
          lastError: { message: 'security_exception: action denied for user [ana]', at },
        },
        { canManage: false }
      );

      expect(status).toEqual(
        expect.objectContaining({
          health: 'degraded',
          lastError: { message: null, at },
        })
      );
      expect(JSON.stringify(status)).not.toMatch(/\bana\b/);
    });
  });

  // Nothing else says it: the summaries are built and read as usual, and only a deployment
  // keeping to a policy is let down.
  describe('a deletion that failed', () => {
    const failed = { message: 'security_exception', at: secondsAgo(30) };

    it('is reported apart from the run, which wrote its summaries', async () => {
      expect(await statusOf(healthyState, { retentionError: failed })).toMatchObject({
        health: 'healthy',
        lastError: null,
        retentionError: failed,
      });
    });

    // Elasticsearch names indices and roles in it, as it does when a run fails.
    it('keeps the reason from users who do not manage sessions', async () => {
      const { retentionError } = await statusOf(healthyState, {
        retentionError: failed,
        canManage: false,
      });

      expect(retentionError).toEqual({ message: null, at: secondsAgo(30) });
    });
  });
});

describe('getSessionsStatusResponse', () => {
  it('reports the browser sessions as before, and the mobile ones from their own task', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.get.mockImplementation(async (id) => {
      if (id === MOBILE_SESSIONS_TASK_ID) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', id);
      }
      return taskManagerMock.createTask({ id, state: healthyState, userScope });
    });

    const response = await getSessionsStatusResponse({ taskManager, settings, now: NOW });

    expect(response).toEqual(
      expect.objectContaining({
        installed: true,
        health: 'healthy',
        currentVersion: SESSIONS_VERSION,
      })
    );
    expect(response.mobile).toEqual({ ...MISSING, currentVersion: MOBILE_SESSIONS_VERSION });
    expect(taskManager.get).toHaveBeenCalledWith(SESSIONS_TASK_ID);
    expect(taskManager.get).toHaveBeenCalledWith(MOBILE_SESSIONS_TASK_ID);
  });

  it('reports the mobile request rollups from their own task, apart from the mobile sessions', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.get.mockImplementation(async (id) => {
      if (id === MOBILE_REQUESTS_TASK_ID) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', id);
      }
      return taskManagerMock.createTask({
        id,
        state: { ...healthyState, version: MOBILE_SESSIONS_VERSION },
        userScope,
      });
    });

    const response = await getSessionsStatusResponse({ taskManager, settings, now: NOW });

    expect(response.mobile).toEqual(expect.objectContaining({ installed: true }));
    expect(response.mobileRequests).toEqual({
      ...MISSING,
      currentVersion: MOBILE_REQUESTS_VERSION,
    });
    expect(taskManager.get).toHaveBeenCalledWith(MOBILE_REQUESTS_TASK_ID);
  });
});

describe('retentionTaskNeedsSetUp', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;

  const mockRetention = (overrides: Partial<ConcreteTaskInstance> | undefined) =>
    taskManager.get.mockImplementation(async (id) => {
      if (!overrides) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', id);
      }
      return taskManagerMock.createTask({
        id: SESSIONS_RETENTION_TASK_ID,
        state: {},
        userScope,
        ...overrides,
      });
    });

  beforeEach(() => {
    taskManager = taskManagerMock.createStart();
  });

  it('is true when the task is missing', async () => {
    mockRetention(undefined);

    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(true);
  });

  it('is false for a task whose key works', async () => {
    mockRetention({});

    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(false);
  });

  it('is true when Elasticsearch rejected the key the task has, or it has none', async () => {
    mockRetention({ state: { apiKeyInvalid: true, failedApiKeyId: 'key-1' } });
    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(true);

    mockRetention({ userScope: undefined });
    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(true);
  });

  // A key granted before a family existed can't delete its weeks; one granted now can.
  it('is true when the key the task has lacks a privilege a family needs', async () => {
    mockRetention({ state: { keyLacksPrivileges: true, failedApiKeyId: 'key-1' } });
    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(true);

    mockRetention({ state: { keyLacksPrivileges: true, failedApiKeyId: 'old-key' } });
    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(false);
  });

  it('is false when the rejected key was replaced since', async () => {
    mockRetention({ state: { apiKeyInvalid: true, failedApiKeyId: 'old-key' } });

    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(false);
  });

  it('is false once sessions were turned off', async () => {
    mockRetention({ enabled: false, userScope: undefined });

    expect(await retentionTaskNeedsSetUp(taskManager)).toBe(false);
  });
});

describe('sessionsTurnedOff', () => {
  const response = (
    disabled: Partial<Record<'browser' | 'mobile' | 'mobileRequests', boolean>>
  ): SessionsStatusResponse => ({
    ...MISSING,
    disabled: disabled.browser ?? false,
    mobile: { ...MISSING, disabled: disabled.mobile ?? false },
    mobileRequests: { ...MISSING, disabled: disabled.mobileRequests ?? false },
  });

  it('is false while every task runs', () => {
    expect(sessionsTurnedOff(response({}))).toBe(false);
  });

  it.each(['browser', 'mobile', 'mobileRequests'] as const)(
    'is true when the %s task was turned off, even with another still missing',
    (task) => {
      expect(sessionsTurnedOff(response({ [task]: true }))).toBe(true);
    }
  );
});
