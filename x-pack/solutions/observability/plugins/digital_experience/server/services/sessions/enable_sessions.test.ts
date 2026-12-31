/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  MOBILE_CRASH_GROUPS_INDEX_BASE,
  MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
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
  type SessionsEnableStep,
} from './enable_sessions';
import { MOBILE_SESSIONS_PLATFORM } from './sessions_platforms';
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
      [SESSIONS_TASK_ID, MOBILE_SESSIONS_TASK_ID, SESSIONS_RETENTION_TASK_ID],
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
    expect(esClient.asInternalUser.indices.putIndexTemplate).toHaveBeenCalledTimes(2);
    // Both templates are on their way, and the index step has not started.
    expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();

    release();
    await enabling;
    // The browser's, the mobile's and the mobile crash groups' indices.
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledTimes(3);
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

  it('puts the mobile crash groups template and creates their week’s index, and the browser has none', async () => {
    await enable();

    const templates = esClient.asInternalUser.indices.putIndexTemplate.mock.calls.map(
      ([template]) => template.name
    );
    expect(templates).toEqual([
      SESSIONS_INDEX_TEMPLATE_NAME,
      MOBILE_SESSIONS_INDEX_TEMPLATE_NAME,
      MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
    ]);
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      { index: sessionsIndexFor(MOBILE_CRASH_GROUPS_INDEX_BASE, Date.now()) },
      expect.anything()
    );
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledTimes(3);
  });

  it('sets up only the given platforms', async () => {
    await enableSessions({
      esClient,
      request,
      taskManager,
      canEncrypt: true,
      settings,
      isServerless: true,
      logger,
      platforms: [MOBILE_SESSIONS_PLATFORM],
    });

    // The mobile sessions' template and its crash groups'.
    expect(esClient.asInternalUser.indices.putIndexTemplate).toHaveBeenCalledTimes(2);
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      { index: sessionsIndexFor(MOBILE_SESSIONS_INDEX_BASE, Date.now()) },
      expect.anything()
    );
    // The platform asked for, and the retention task, which serves every platform.
    expect(taskManager.ensureScheduled).toHaveBeenCalledTimes(2);
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ id: MOBILE_SESSIONS_TASK_ID }),
      expect.anything()
    );
    expect(taskManager.bulkEnable).toHaveBeenCalledWith(
      [MOBILE_SESSIONS_TASK_ID, SESSIONS_RETENTION_TASK_ID],
      false,
      { request }
    );
    expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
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
    expect(checkSessionsPrivileges).toHaveBeenCalledWith(client, { isServerless: false });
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
