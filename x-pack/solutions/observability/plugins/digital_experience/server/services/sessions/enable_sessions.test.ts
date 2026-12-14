/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
  MOBILE_REQUESTS_INDEX_BASE,
  MOBILE_REQUESTS_INDEX_TEMPLATE_NAME,
  MOBILE_REQUESTS_TASK_ID,
  MOBILE_REQUESTS_TASK_TYPE,
  MOBILE_SESSIONS_INDEX_BASE,
  MOBILE_SESSIONS_INDEX_TEMPLATE_NAME,
  MOBILE_SESSIONS_TASK_ID,
  SESSIONS_RETENTION_INTERVAL,
  SESSIONS_RETENTION_TASK_ID,
  SESSIONS_RETENTION_TASK_TYPE,
  MOBILE_SESSIONS_TASK_TYPE,
  SESSIONS_INDEX_BASE,
  sessionsIndexFor,
  SESSIONS_INDEX_TEMPLATE_NAME,
  SESSIONS_TASK_ID,
  SESSIONS_TASK_TYPE,
} from '../../../common/sessions';
import {
  NO_ENCRYPTION_KEY_MESSAGE,
  SessionsEnableError,
  canEnableSessions,
  enableSessions,
  enableableSelectionOf,
  type SessionsEnableStep,
} from './enable_sessions';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_REQUESTS_ROLLUPS,
  MOBILE_SESSIONS_PLATFORM,
  fullSetUpOf,
  type SessionsSetUpSelection,
} from './sessions_platforms';
import { checkSessionsPrivileges } from './sessions_privileges';
import { SessionsPrivilegesError } from './sessions_privileges_error';
import { SessionsRestrictedReadError } from './sessions_restricted_read_error';

jest.mock('./sessions_privileges');

type ScopedClient = ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;
type TaskManager = ReturnType<typeof taskManagerMock.createStart>;

const settings = { frequency: '1m', concurrency: 2, retention: { enabled: false, periodDays: 30 } };

const esError = (statusCode: number, type: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type } },
    headers: {},
    warnings: null,
    meta: {} as never,
  });

const withKey = (id: string) =>
  taskManagerMock.createTask({
    id,
    userScope: { apiKeyId: `${id}-key`, apiKeyCreatedByUser: false, spaceId: DEFAULT_SPACE_ID },
  });

const notFound = (id: string) => SavedObjectsErrorHelpers.createGenericNotFoundError('task', id);

describe('enableSessions', () => {
  let esClient: ScopedClient;
  let taskManager: TaskManager;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  const request = httpServerMock.createKibanaRequest();

  const enable = ({ canEncrypt = true }: { canEncrypt?: boolean } = {}) =>
    enableSessions({
      esClient,
      request,
      taskManager,
      canEncrypt,
      settings,
      isServerless: true,
      logger,
    });

  const enableError = async (options?: { canEncrypt?: boolean }) =>
    enable(options).then(
      () => {
        throw new Error('expected enabling to fail');
      },
      (error) => error
    );

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createScopedClusterClient();
    taskManager = taskManagerMock.createStart();
    // Every task is there with a working key unless a test says otherwise.
    taskManager.get.mockImplementation(async (id) => withKey(id));
    taskManager.bulkEnable.mockResolvedValue({ tasks: [], errors: [] });
    logger = loggingSystemMock.createLogger();
    jest.mocked(checkSessionsPrivileges).mockResolvedValue();
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('puts the template, creates the index, schedules the task and runs it right away', async () => {
    await enable();

    expect(checkSessionsPrivileges).toHaveBeenCalledWith(esClient.asCurrentUser, {
      isServerless: true,
      selection: fullSetUpOf(),
    });
    // Kibana owns the template; the index is the user's, like the summaries the task writes.
    expect(esClient.asInternalUser.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ name: SESSIONS_INDEX_TEMPLATE_NAME }),
      expect.anything()
    );
    expect(esClient.asCurrentUser.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      { index: sessionsIndexFor(SESSIONS_INDEX_BASE, Date.now()) },
      expect.anything()
    );
    expect(esClient.asInternalUser.indices.create).not.toHaveBeenCalled();
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SESSIONS_TASK_ID,
        taskType: SESSIONS_TASK_TYPE,
        schedule: { interval: '1m' },
      }),
      { request, regenerateApiKey: true, includeRunningTasks: true }
    );
    // One task deletes for every platform, with a key of its own.
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SESSIONS_RETENTION_TASK_ID,
        taskType: SESSIONS_RETENTION_TASK_TYPE,
        schedule: { interval: SESSIONS_RETENTION_INTERVAL },
      }),
      { request, regenerateApiKey: true, includeRunningTasks: true }
    );
    // A no-op unless sessions were turned off.
    expect(taskManager.bulkEnable).toHaveBeenCalledWith(
      [
        SESSIONS_TASK_ID,
        MOBILE_SESSIONS_TASK_ID,
        MOBILE_REQUESTS_TASK_ID,
        SESSIONS_RETENTION_TASK_ID,
      ],
      false,
      { request }
    );
    expect(taskManager.runSoon).toHaveBeenCalledWith(SESSIONS_TASK_ID);
  });

  it('fails at the task step when the task cannot be turned back on', async () => {
    taskManager.bulkEnable.mockResolvedValue({
      tasks: [],
      errors: [{ type: 'task', id: SESSIONS_TASK_ID, error: { type: 'conflict', reason: 'x' } }],
    });

    const error = await enableError();

    expect(error).toBeInstanceOf(SessionsEnableError);
    expect(error.step).toBe('task');
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it('sets the mobile sessions up the same way', async () => {
    await enable();

    expect(esClient.asInternalUser.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ name: MOBILE_SESSIONS_INDEX_TEMPLATE_NAME }),
      expect.anything()
    );
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      { index: sessionsIndexFor(MOBILE_SESSIONS_INDEX_BASE, Date.now()) },
      expect.anything()
    );
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ id: MOBILE_SESSIONS_TASK_ID, taskType: MOBILE_SESSIONS_TASK_TYPE }),
      { request, regenerateApiKey: true, includeRunningTasks: true }
    );
    expect(taskManager.runSoon).toHaveBeenCalledWith(MOBILE_SESSIONS_TASK_ID);
  });

  it('sets the mobile request rollups up with the mobile sessions', async () => {
    await enable();

    expect(esClient.asInternalUser.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ name: MOBILE_REQUESTS_INDEX_TEMPLATE_NAME }),
      expect.anything()
    );
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      { index: sessionsIndexFor(MOBILE_REQUESTS_INDEX_BASE, Date.now()) },
      expect.anything()
    );
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: MOBILE_REQUESTS_TASK_ID,
        taskType: MOBILE_REQUESTS_TASK_TYPE,
        schedule: { interval: '1m' },
      }),
      { request, regenerateApiKey: true, includeRunningTasks: true }
    );
    expect(taskManager.runSoon).toHaveBeenCalledWith(MOBILE_REQUESTS_TASK_ID);
  });

  it('sets every platform up at once, as the user waits for each round trip', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    esClient.asInternalUser.indices.putIndexTemplate.mockImplementation((async () => {
      await held;
      return { acknowledged: true };
    }) as never);

    const enabling = enable();
    await new Promise((resolve) => setImmediate(resolve));
    // The browser's, the mobile's, the crash groups' and the rollups' templates are on their way,
    // and the index step has not started.
    expect(esClient.asInternalUser.indices.putIndexTemplate).toHaveBeenCalledTimes(4);
    expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();

    release();
    await enabling;
    // The browser's, the mobile's, the mobile crash groups' and the request rollups' indices.
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledTimes(4);
  });

  it('fails only once every platform has settled, so a retry never overlaps with one still writing', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The browser's template fails at once, the mobile's is still on its way.
    esClient.asInternalUser.indices.putIndexTemplate.mockImplementation((async ({
      name,
    }: {
      name: string;
    }) => {
      if (name === SESSIONS_INDEX_TEMPLATE_NAME) {
        throw new Error('template rejected');
      }
      await held;
      return { acknowledged: true };
    }) as never);

    let outcome: 'pending' | 'failed' = 'pending';
    const enabling = enable().catch((error) => {
      outcome = 'failed';
      return error;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(outcome).toBe('pending');

    release();
    expect(String(await enabling)).toContain('template rejected');
    expect(outcome).toBe('failed');
  });

  it('puts the mobile crash groups and request rollups templates and creates their week’s indices, and the browser has none', async () => {
    await enable();

    const templates = esClient.asInternalUser.indices.putIndexTemplate.mock.calls.map(
      ([template]) => template.name
    );
    expect(templates).toEqual([
      SESSIONS_INDEX_TEMPLATE_NAME,
      MOBILE_SESSIONS_INDEX_TEMPLATE_NAME,
      MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
      MOBILE_REQUESTS_INDEX_TEMPLATE_NAME,
    ]);
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      { index: sessionsIndexFor(MOBILE_CRASH_GROUPS_INDEX_BASE, Date.now()) },
      expect.anything()
    );
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledTimes(4);
  });

  describe('with a selection', () => {
    const enableSelection = (selection: SessionsSetUpSelection) =>
      enableSessions({
        esClient,
        request,
        taskManager,
        canEncrypt: true,
        settings,
        isServerless: true,
        logger,
        selection,
      });

    it('sets up only the rollups an upgrade added, leaving the working tasks and their keys alone', async () => {
      const selection = { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: false };

      await enableSelection(selection);

      expect(checkSessionsPrivileges).toHaveBeenCalledWith(esClient.asCurrentUser, {
        isServerless: true,
        selection,
      });
      expect(
        esClient.asInternalUser.indices.putIndexTemplate.mock.calls.map(([{ name }]) => name)
      ).toEqual([MOBILE_REQUESTS_INDEX_TEMPLATE_NAME]);
      expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledTimes(1);
      expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
        { index: sessionsIndexFor(MOBILE_REQUESTS_INDEX_BASE, Date.now()) },
        expect.anything()
      );
      // Neither the mobile summaries task nor the retention task gets a new key.
      expect(taskManager.ensureScheduled).toHaveBeenCalledTimes(1);
      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: MOBILE_REQUESTS_TASK_ID }),
        { request, regenerateApiKey: true, includeRunningTasks: true }
      );
      expect(taskManager.bulkEnable).toHaveBeenCalledWith([MOBILE_REQUESTS_TASK_ID], false, {
        request,
      });
      expect(taskManager.runSoon.mock.calls).toEqual([[MOBILE_REQUESTS_TASK_ID]]);
    });

    it('sets up a platform with its companions, without its rollups unless they are selected', async () => {
      await enableSelection({
        platforms: [MOBILE_SESSIONS_PLATFORM],
        rollups: [],
        retention: false,
      });

      expect(
        esClient.asInternalUser.indices.putIndexTemplate.mock.calls.map(([{ name }]) => name)
      ).toEqual([MOBILE_SESSIONS_INDEX_TEMPLATE_NAME, MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME]);
      expect(taskManager.ensureScheduled.mock.calls.map(([{ id }]) => id)).toEqual([
        MOBILE_SESSIONS_TASK_ID,
      ]);
      expect(taskManager.bulkEnable).toHaveBeenCalledWith([MOBILE_SESSIONS_TASK_ID], false, {
        request,
      });
    });

    it('repairs only the retention task when only its key is gone', async () => {
      await enableSelection({ platforms: [], rollups: [], retention: true });

      expect(esClient.asInternalUser.indices.putIndexTemplate).not.toHaveBeenCalled();
      expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();
      expect(taskManager.ensureScheduled.mock.calls.map(([{ id }]) => id)).toEqual([
        SESSIONS_RETENTION_TASK_ID,
      ]);
      expect(taskManager.bulkEnable).toHaveBeenCalledWith([SESSIONS_RETENTION_TASK_ID], false, {
        request,
      });
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('repairs the browser task alone, with the browser privileges only', async () => {
      const selection = { platforms: [BROWSER_SESSIONS_PLATFORM], rollups: [], retention: false };

      await enableSelection(selection);

      expect(checkSessionsPrivileges).toHaveBeenCalledWith(esClient.asCurrentUser, {
        isServerless: true,
        selection,
      });
      expect(taskManager.ensureScheduled.mock.calls.map(([{ id }]) => id)).toEqual([
        SESSIONS_TASK_ID,
      ]);
    });
  });

  describe('as a repair', () => {
    const repair = (selection: SessionsSetUpSelection) =>
      enableSessions({
        esClient,
        request,
        taskManager,
        canEncrypt: true,
        settings,
        isServerless: true,
        logger,
        selection,
        mode: 'repair',
      });

    // A manager opening the app after an upgrade gets the missing task and nothing else.
    it('creates the missing rollups task, leaving the working tasks’ keys and schedules alone', async () => {
      taskManager.get.mockImplementation(async (id) => {
        if (id === MOBILE_REQUESTS_TASK_ID) {
          throw notFound(id);
        }
        return withKey(id);
      });

      await repair({
        platforms: [MOBILE_SESSIONS_PLATFORM],
        rollups: [MOBILE_REQUESTS_ROLLUPS],
        retention: true,
      });

      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(taskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: MOBILE_REQUESTS_TASK_ID,
          taskType: MOBILE_REQUESTS_TASK_TYPE,
        }),
        { request }
      );
      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
      // A repair never turns a task back on.
      expect(taskManager.bulkEnable).not.toHaveBeenCalled();
    });

    it('gives a new key only to the task whose key no longer works', async () => {
      taskManager.get.mockImplementation(async (id) =>
        id === SESSIONS_TASK_ID
          ? { ...withKey(id), state: { apiKeyInvalid: true, failedApiKeyId: `${id}-key` } }
          : withKey(id)
      );

      await repair(fullSetUpOf());

      expect(taskManager.ensureScheduled.mock.calls.map(([{ id }]) => id)).toEqual([
        SESSIONS_TASK_ID,
      ]);
      expect(taskManager.schedule).not.toHaveBeenCalled();
    });

    it('leaves a task alone that was turned off since it was selected', async () => {
      taskManager.get.mockImplementation(async (id) => ({
        ...withKey(id),
        enabled: false,
        state: { apiKeyInvalid: true, failedApiKeyId: `${id}-key` },
      }));

      await repair({ platforms: [BROWSER_SESSIONS_PLATFORM], rollups: [], retention: false });

      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
      expect(taskManager.bulkEnable).not.toHaveBeenCalled();
    });
  });

  it('checks the privileges first, then runs the steps in order', async () => {
    await enable();

    const order = [
      jest.mocked(checkSessionsPrivileges),
      esClient.asInternalUser.indices.putIndexTemplate,
      esClient.asCurrentUser.indices.create,
      taskManager.ensureScheduled,
      taskManager.bulkEnable,
      taskManager.runSoon,
    ].map((fn) => fn.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('changes nothing for a user who may not set sessions up', async () => {
    const refused = new SessionsPrivilegesError(['index:logs-*.otel-*:read']);
    jest.mocked(checkSessionsPrivileges).mockRejectedValue(refused);

    expect(await enableError()).toBe(refused);
    expect(esClient.asInternalUser.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('fails at the credentials step when Kibana cannot store the API key', async () => {
    const error = await enableError({ canEncrypt: false });

    expect(error).toBeInstanceOf(SessionsEnableError);
    expect(error.step).toBe('credentials');
    expect(error.message).toContain(NO_ENCRYPTION_KEY_MESSAGE);
    expect(esClient.asInternalUser.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
  });

  it('keeps an existing index', async () => {
    esClient.asCurrentUser.indices.create.mockRejectedValue(
      esError(400, 'resource_already_exists_exception')
    );

    await expect(enable()).resolves.toBeUndefined();
    expect(taskManager.ensureScheduled).toHaveBeenCalled();
  });

  describe.each<[SessionsEnableStep, (cause: Error) => void]>([
    [
      'template',
      (cause) => esClient.asInternalUser.indices.putIndexTemplate.mockRejectedValue(cause),
    ],
    ['index', (cause) => esClient.asCurrentUser.indices.create.mockRejectedValue(cause)],
    ['task', (cause) => taskManager.ensureScheduled.mockRejectedValue(cause)],
  ])('when the %s step fails', (step, fail) => {
    const cause = esError(403, 'security_exception');

    it('names the step and keeps the cause', async () => {
      fail(cause);

      const error = await enableError();

      expect(error).toBeInstanceOf(SessionsEnableError);
      expect(error.step).toBe(step);
      expect(error.cause).toBe(cause);
      expect(error.message).toBe(`Enabling sessions failed at the ${step} step: ${cause.message}`);
    });

    it('stops before the later steps', async () => {
      fail(cause);

      await enableError();

      const steps: Record<SessionsEnableStep, boolean> = {
        credentials: true,
        template: esClient.asInternalUser.indices.putIndexTemplate.mock.calls.length > 0,
        index: esClient.asCurrentUser.indices.create.mock.calls.length > 0,
        task: taskManager.ensureScheduled.mock.calls.length > 0,
      };
      const attempted = (Object.keys(steps) as SessionsEnableStep[]).filter((name) => steps[name]);
      expect(attempted.at(-1)).toBe(step);
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });
  });

  it('enables sessions even when the task cannot run right away', async () => {
    taskManager.runSoon.mockRejectedValue(new Error('task is already running'));

    await expect(enable()).resolves.toBeUndefined();
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('task is already running'));
  });
});

describe('enableableSelectionOf', () => {
  afterEach(() => {
    jest.resetAllMocks();
  });

  // A user with the browser grants can repair the browser task while the rollups need one they lack.
  it('keeps each task the user can set up, checked on its own', async () => {
    jest.mocked(checkSessionsPrivileges).mockImplementation(async (_client, { selection }) => {
      if (selection?.rollups.length) {
        throw new SessionsPrivilegesError([
          'index:digital-experience-sessions-requests-mobile-*:index',
        ]);
      }
    });

    const enableable = await enableableSelectionOf({
      client: elasticsearchServiceMock.createElasticsearchClient(),
      canEncrypt: true,
      isServerless: false,
      logger: loggingSystemMock.createLogger(),
      selection: {
        platforms: [BROWSER_SESSIONS_PLATFORM],
        rollups: [MOBILE_REQUESTS_ROLLUPS],
        retention: true,
      },
    });

    expect(enableable).toEqual({
      platforms: [BROWSER_SESSIONS_PLATFORM],
      rollups: [],
      retention: true,
    });
    expect(checkSessionsPrivileges).toHaveBeenCalledTimes(3);
  });
});

describe('canEnableSessions', () => {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  const logger = loggingSystemMock.createLogger();

  const canEnable = (canEncrypt = true) =>
    canEnableSessions({ client, canEncrypt, isServerless: false, logger });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('is true when the user passes the checks enabling runs', async () => {
    jest.mocked(checkSessionsPrivileges).mockResolvedValue();

    expect(await canEnable()).toBe(true);
    expect(checkSessionsPrivileges).toHaveBeenCalledWith(client, {
      isServerless: false,
      selection: fullSetUpOf(),
    });
  });

  it('checks the privileges of what would be set up', async () => {
    jest.mocked(checkSessionsPrivileges).mockResolvedValue();
    const selection = { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: false };

    expect(
      await canEnableSessions({ client, canEncrypt: true, isServerless: false, logger, selection })
    ).toBe(true);
    expect(checkSessionsPrivileges).toHaveBeenCalledWith(client, {
      isServerless: false,
      selection,
    });
  });

  it('is false without checking the user when Kibana cannot store the API key', async () => {
    expect(await canEnable(false)).toBe(false);
    expect(checkSessionsPrivileges).not.toHaveBeenCalled();
  });

  it.each([
    ['missing privileges', new SessionsPrivilegesError(['index:logs-*.otel-*:read'])],
    ['a filtered source read', new SessionsRestrictedReadError(['logs-*.otel-*'], 'filtered')],
  ])('is false for %s, which is expected', async (_name, error) => {
    jest.mocked(checkSessionsPrivileges).mockRejectedValue(error);

    expect(await canEnable()).toBe(false);
    expect(logger.debug).not.toHaveBeenCalled();
  });

  it('is false, and logs why, when the check itself fails', async () => {
    jest.mocked(checkSessionsPrivileges).mockRejectedValue(new Error('no shards available'));

    expect(await canEnable()).toBe(false);
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('no shards available'));
  });
});
