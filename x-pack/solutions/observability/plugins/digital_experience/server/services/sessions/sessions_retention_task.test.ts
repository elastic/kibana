/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import {
  TaskCost,
  TaskPriority,
  type TaskDefinitionRegistry,
} from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  MOBILE_REQUESTS_VERSION,
  MOBILE_SESSIONS_VERSION,
  SESSIONS_RETENTION_INTERVAL,
  SESSIONS_RETENTION_TASK_ID,
  SESSIONS_RETENTION_TASK_TYPE,
  SESSIONS_VERSION,
} from '../../../common/sessions';
import { dropSessionsIndices } from './sessions_index';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_CRASH_GROUPS_COMPANION,
  MOBILE_REQUESTS_ROLLUPS,
  MOBILE_SESSIONS_PLATFORM,
} from './sessions_platforms';
import {
  ensureSessionsRetentionTask,
  registerSessionsRetentionTask,
  runSessionsRetentionTask,
  type SessionsRetentionTaskState,
} from './sessions_retention_task';
import { getSessionsTask } from './sessions_status';
import { NO_API_KEY_MESSAGE, type SessionsTaskState } from './sessions_task';

jest.mock('./sessions_index');
jest.mock('./sessions_status');

const NOW = Date.UTC(2026, 10, 10, 12);
const AT = new Date(NOW).toISOString();
const HOUR_MS = 60 * 60 * 1000;
const RETENTION = { enabled: true, periodDays: 30 };

/** Summaries that have reached the present, so every week they will ever fill is filled. */
const current = (version: number): SessionsTaskState => ({
  version,
  checkpoint: new Date(NOW - 60_000).toISOString(),
  caughtUp: true,
});

const esError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'security_exception', reason: 'no' } },
    warnings: null,
    meta: {} as never,
  });

describe('runSessionsRetentionTask', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  const { signal } = new AbortController();

  /** Both platforms' summaries and the mobile request rollups current, unless a test says otherwise. */
  const withSummaries = (
    browser: SessionsTaskState | undefined,
    mobile: SessionsTaskState | undefined = current(MOBILE_SESSIONS_VERSION),
    {
      enabled = true,
      rollups = current(MOBILE_REQUESTS_VERSION),
    }: { enabled?: boolean; rollups?: SessionsTaskState } = {}
  ) =>
    jest.mocked(getSessionsTask).mockImplementation(async (_taskManager, { taskId }) => {
      const state = {
        [BROWSER_SESSIONS_PLATFORM.taskId]: browser,
        [MOBILE_SESSIONS_PLATFORM.taskId]: mobile,
        [MOBILE_REQUESTS_ROLLUPS.taskId]: rollups,
      }[taskId];
      return state && ({ enabled, state } as never);
    });

  const run = (
    state: SessionsRetentionTaskState = {},
    retention = RETENTION,
    ownSignal: AbortSignal = signal
  ) =>
    runSessionsRetentionTask({
      state,
      esClient,
      apiKeyId: 'key-1',
      taskManager,
      signal: ownSignal,
      logger,
      now: NOW,
      retention,
    });

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    taskManager = taskManagerMock.createStart();
    logger = loggingSystemMock.createLogger();
    withSummaries(current(SESSIONS_VERSION));
    jest.mocked(dropSessionsIndices).mockResolvedValue([]);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('drops what every platform has kept long enough, each with its own margin', async () => {
    const { state } = await run();

    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      BROWSER_SESSIONS_PLATFORM,
      {
        now: NOW,
        retention: RETENTION,
        marginMs: BROWSER_SESSIONS_PLATFORM.rebuildHours * HOUR_MS,
      },
      signal
    );
    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_SESSIONS_PLATFORM,
      expect.objectContaining({ marginMs: MOBILE_SESSIONS_PLATFORM.rebuildHours * HOUR_MS }),
      signal
    );
    expect(state).toEqual({
      lastRunAt: AT,
      lastSuccessAt: AT,
      lastError: null,
      apiKeyInvalid: false,
      keyLacksPrivileges: false,
      failedApiKeyId: null,
    });
  });

  it('drops the mobile crash groups’ weeks with the mobile sessions’, by the same dates', async () => {
    await run();

    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_CRASH_GROUPS_COMPANION,
      expect.objectContaining({ marginMs: MOBILE_SESSIONS_PLATFORM.rebuildHours * HOUR_MS }),
      signal
    );
    // The browser has none; the fourth is the mobile request rollups'.
    expect(dropSessionsIndices).toHaveBeenCalledTimes(4);
  });

  it('drops the mobile request rollups’ weeks by their own task, with their own margin', async () => {
    jest
      .mocked(dropSessionsIndices)
      .mockImplementation(async (_client, index) =>
        index === MOBILE_REQUESTS_ROLLUPS
          ? ['digital-experience-sessions-requests-mobile-1-2026.09.07']
          : []
      );

    await run();

    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_REQUESTS_ROLLUPS,
      { now: NOW, retention: RETENTION, marginMs: MOBILE_REQUESTS_ROLLUPS.rebuildHours * HOUR_MS },
      signal
    );
    // Its task records the weeks left; the mobile sessions' dropped nothing.
    expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    expect(taskManager.runSoon).toHaveBeenCalledWith(MOBILE_REQUESTS_ROLLUPS.taskId);
  });

  it.each([
    ['are still being built', { ...current(MOBILE_REQUESTS_VERSION), caughtUp: false }],
    ['belong to another version', current(MOBILE_REQUESTS_VERSION + 1)],
  ])(
    'leaves the mobile request rollups alone while they %s, still dropping the sessions',
    async (_name, rollups) => {
      withSummaries(current(SESSIONS_VERSION), current(MOBILE_SESSIONS_VERSION), { rollups });

      await run();

      expect(dropSessionsIndices).not.toHaveBeenCalledWith(
        esClient,
        MOBILE_REQUESTS_ROLLUPS,
        expect.anything(),
        signal
      );
      expect(dropSessionsIndices).toHaveBeenCalledWith(
        esClient,
        MOBILE_SESSIONS_PLATFORM,
        expect.anything(),
        signal
      );
    }
  );

  // Nothing is deleted for age until a deployment says so, but an older version's weeks still go.
  it('runs with retention off, as an older version is cleaned up either way', async () => {
    const off = { enabled: false, periodDays: 30 };

    await run({}, off);

    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      BROWSER_SESSIONS_PLATFORM,
      expect.objectContaining({ retention: off }),
      signal
    );
  });

  // A week the summaries have yet to fill would be dropped with the sessions it is still missing.
  it.each([
    ['its summaries are still being built', { ...current(SESSIONS_VERSION), caughtUp: false }],
    ['they belong to another version', current(SESSIONS_VERSION - 1)],
  ])('leaves a platform alone while %s', async (_name, browser) => {
    withSummaries(browser);

    await run();

    expect(dropSessionsIndices).not.toHaveBeenCalledWith(
      esClient,
      BROWSER_SESSIONS_PLATFORM,
      expect.anything(),
      signal
    );
    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_SESSIONS_PLATFORM,
      expect.anything(),
      signal
    );
  });

  it('leaves a platform alone when it was never set up', async () => {
    jest.mocked(getSessionsTask).mockResolvedValue(undefined);

    await run();

    expect(dropSessionsIndices).not.toHaveBeenCalled();
  });

  it('leaves a platform alone when sessions were turned off', async () => {
    withSummaries(current(SESSIONS_VERSION), current(MOBILE_SESSIONS_VERSION), { enabled: false });

    await run();

    expect(dropSessionsIndices).not.toHaveBeenCalled();
  });

  // Readers bound their ranges by the weeks the summaries task last listed.
  it('runs the summaries task right away when it dropped a week, and not otherwise', async () => {
    jest
      .mocked(dropSessionsIndices)
      .mockResolvedValueOnce(['digital-experience-sessions-browser-1-2026.09.07'])
      .mockResolvedValueOnce([]);

    await run();

    expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    expect(taskManager.runSoon).toHaveBeenCalledWith(BROWSER_SESSIONS_PLATFORM.taskId);
  });

  it('carries on when the summaries task cannot run right away', async () => {
    jest.mocked(dropSessionsIndices).mockResolvedValue(['week-1']);
    taskManager.runSoon.mockRejectedValue(new Error('already running'));

    const { state } = await run();

    expect(state.lastError).toBeNull();
  });

  // The weeks it left are still expired and the next run drops them, so a deployment would be
  // told retention had failed when nothing is wrong with it.
  it('stops without reporting a failure when it is aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const { state } = await run({}, RETENTION, controller.signal);

    expect(dropSessionsIndices).not.toHaveBeenCalled();
    expect(state).toEqual({ lastRunAt: AT });
  });

  it('reports no failure when the abort lands while a request is in flight', async () => {
    const controller = new AbortController();
    jest.mocked(dropSessionsIndices).mockImplementation(async () => {
      controller.abort();
      throw new Error('The operation was aborted');
    });

    const { state } = await run({}, RETENTION, controller.signal);

    expect(state.lastError).toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('records why deleting failed, and says so once', async () => {
    jest.mocked(dropSessionsIndices).mockRejectedValue(new Error('index_not_found_exception'));

    const { state } = await run();

    // Every family had its turn, each naming its own failure: a companion's apart from its sessions'.
    const message = [
      BROWSER_SESSIONS_PLATFORM.label,
      MOBILE_REQUESTS_ROLLUPS.label,
      MOBILE_SESSIONS_PLATFORM.label,
      `${MOBILE_SESSIONS_PLATFORM.label} (${MOBILE_CRASH_GROUPS_COMPANION.name})`,
    ]
      .map((label) => `${label}: index_not_found_exception`)
      .join('; ');
    expect(state).toMatchObject({
      lastRunAt: AT,
      lastError: { message, at: AT },
      apiKeyInvalid: false,
    });
    expect(logger.warn).toHaveBeenCalledWith(
      `Deleting the expired session summaries failed: ${message}`
    );

    logger.warn.mockClear();
    await run(state);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('still drops the mobile sessions’ weeks when the rollups’ cannot be listed, and reports the rollups', async () => {
    jest.mocked(dropSessionsIndices).mockImplementation(async (_client, index) => {
      if (index === MOBILE_REQUESTS_ROLLUPS) {
        throw new Error('cannot list the rollups');
      }
      return index === MOBILE_SESSIONS_PLATFORM
        ? ['digital-experience-sessions-mobile-1-2026.09.07']
        : [];
    });

    const { state } = await run();

    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_SESSIONS_PLATFORM,
      expect.anything(),
      signal
    );
    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_CRASH_GROUPS_COMPANION,
      expect.anything(),
      signal
    );
    expect(taskManager.runSoon).toHaveBeenCalledWith(MOBILE_SESSIONS_PLATFORM.taskId);
    expect(state).toMatchObject({
      lastError: { message: `${MOBILE_REQUESTS_ROLLUPS.label}: cannot list the rollups`, at: AT },
      apiKeyInvalid: false,
    });
  });

  it('still drops the crash groups’ weeks when the mobile sessions’ cannot be listed', async () => {
    jest.mocked(dropSessionsIndices).mockImplementation(async (_client, index) => {
      if (index === MOBILE_SESSIONS_PLATFORM) {
        throw new Error('cannot list the mobile sessions');
      }
      return index === MOBILE_CRASH_GROUPS_COMPANION
        ? ['digital-experience-sessions-crashes-mobile-1-2026.09.07']
        : [];
    });

    const { state } = await run();

    expect(dropSessionsIndices).toHaveBeenCalledWith(
      esClient,
      MOBILE_CRASH_GROUPS_COMPANION,
      expect.anything(),
      signal
    );
    expect(taskManager.runSoon).toHaveBeenCalledWith(MOBILE_SESSIONS_PLATFORM.taskId);
    expect(state.lastError?.message).toBe(
      `${MOBILE_SESSIONS_PLATFORM.label}: cannot list the mobile sessions`
    );
  });

  // A key granted before a family existed works, but can't delete that family's weeks: setting
  // sessions up again gives the task one that can, without touching the summaries tasks.
  it('records that its key lacks a privilege when a family answers 403, with its id', async () => {
    jest.mocked(dropSessionsIndices).mockImplementation(async (_client, index) => {
      if (index === MOBILE_REQUESTS_ROLLUPS) {
        throw esError(403);
      }
      return [];
    });

    const { state } = await run();

    expect(state).toMatchObject({
      apiKeyInvalid: false,
      keyLacksPrivileges: true,
      failedApiKeyId: 'key-1',
    });
  });

  it('marks its API key invalid when Elasticsearch rejects it, with its id', async () => {
    jest.mocked(dropSessionsIndices).mockRejectedValue(esError(401));

    const { state } = await run();

    expect(state).toMatchObject({ apiKeyInvalid: true, failedApiKeyId: 'key-1' });
  });

  it('clears the failure once a deletion works, and says so', async () => {
    const { state } = await run({ lastError: { message: 'security_exception', at: AT } });

    expect(state.lastError).toBeNull();
    expect(logger.info).toHaveBeenCalledWith('Deleting the expired session summaries works again.');
  });

  // Kibana's own user may not delete these indices, so there is nothing to fall back to.
  it('fails without an API key of its own', async () => {
    esClient = undefined as never;

    const { state } = await run();

    expect(state.lastError).toEqual({ message: NO_API_KEY_MESSAGE, at: AT });
    expect(dropSessionsIndices).not.toHaveBeenCalled();
  });
});

describe('registerSessionsRetentionTask', () => {
  const setUp = () => {
    const core = coreMock.createSetup();
    const logger = loggingSystemMock.createLogger();
    const taskManager = taskManagerMock.createSetup();
    const taskManagerStart = taskManagerMock.createStart();
    const getSettings = jest
      .fn()
      .mockResolvedValue({ frequency: '1m', concurrency: 2, retention: RETENTION });
    registerSessionsRetentionTask({
      core,
      logger,
      taskManager,
      getSettings,
      getTaskManager: () => taskManagerStart,
    });
    const definitions: TaskDefinitionRegistry =
      taskManager.registerTaskDefinitions.mock.calls[0][0];
    return { core, getSettings, definition: definitions[SESSIONS_RETENTION_TASK_TYPE] };
  };

  beforeEach(() => {
    jest.mocked(getSessionsTask).mockResolvedValue(undefined);
    jest.mocked(dropSessionsIndices).mockResolvedValue([]);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  // A few requests, deferred under load: a week that has already expired can wait.
  it('registers an ordinary task of its own type, deferred under load', () => {
    const { definition } = setUp();

    expect(definition).toEqual(
      expect.objectContaining({
        title: 'Digital Experience session summaries retention',
        cost: TaskCost.Normal,
        priority: TaskPriority.Maintenance,
        timeout: '2m',
      })
    );
  });

  it('validates the state of version 1 and keeps it as it is', () => {
    const { definition } = setUp();
    const version1 = definition.stateSchemaByVersion?.[1];
    const state: SessionsRetentionTaskState = { lastRunAt: AT, lastError: null };

    expect(version1?.schema.validate(state)).toEqual(state);
    expect(version1?.schema.validate({})).toEqual({});
    expect(() => version1?.schema.validate({ apiKeyInvalid: 'yes' })).toThrow();
    expect(version1?.up(state)).toBe(state);
  });

  it('runs with the API key granted on behalf of the user who enabled sessions', async () => {
    const { core, getSettings, definition } = setUp();
    const [coreStart] = await core.getStartServices();
    const fakeRequest = httpServerMock.createKibanaRequest();

    const result = await definition
      .createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: taskManagerMock.createTask({ state: {} }),
          fakeRequest,
        })
      )
      .run();

    expect(coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(fakeRequest);
    expect(getSettings).toHaveBeenCalled();
    expect(result).toEqual({ state: expect.objectContaining({ lastError: null }) });
  });

  it('fails the run when it has no API key', async () => {
    const { definition } = setUp();

    const result = await definition
      .createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: taskManagerMock.createTask({ state: {} }),
        })
      )
      .run();

    expect(result).toEqual({
      state: expect.objectContaining({
        lastError: expect.objectContaining({ message: NO_API_KEY_MESSAGE }),
      }),
    });
  });
});

// Enabling sessions grants this task its key, and that no longer happens once both platform
// tasks are healthy, so a deployment set up before the task existed would never delete.
describe('ensureSessionsRetentionTask', () => {
  const taskManager = taskManagerMock.createStart();
  const request = httpServerMock.createKibanaRequest();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('schedules it hourly when there is none, with a key of its own granted for the request', async () => {
    jest.mocked(getSessionsTask).mockResolvedValue(undefined);

    await ensureSessionsRetentionTask({ taskManager, request });

    expect(taskManager.schedule).toHaveBeenCalledWith(
      {
        id: SESSIONS_RETENTION_TASK_ID,
        taskType: SESSIONS_RETENTION_TASK_TYPE,
        schedule: { interval: SESSIONS_RETENTION_INTERVAL },
        params: {},
        state: {},
      },
      { request }
    );
  });

  // Scheduling it again would grant a new key and invalidate the one it is running with.
  it('leaves one that is there alone', async () => {
    jest
      .mocked(getSessionsTask)
      .mockResolvedValue(taskManagerMock.createTask({ id: SESSIONS_RETENTION_TASK_ID }));

    await ensureSessionsRetentionTask({ taskManager, request });

    expect(taskManager.schedule).not.toHaveBeenCalled();
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });
});
