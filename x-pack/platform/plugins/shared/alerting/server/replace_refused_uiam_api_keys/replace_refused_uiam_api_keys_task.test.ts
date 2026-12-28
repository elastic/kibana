/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { loggingSystemMock, coreMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { CoreSetup } from '@kbn/core/server';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { ConcreteTaskInstance, RunContext } from '@kbn/task-manager-plugin/server';
import {
  ReplaceRefusedUiamApiKeysTask,
  REPLACE_REFUSED_UIAM_API_KEYS_FLAG,
  TASK_ID,
  TASK_TYPE,
  TASK_SCHEDULE,
  emptyState,
} from './replace_refused_uiam_api_keys_task';
import type { AlertingPluginsStart } from '../plugin';
import { probeUiamApiKey, type UiamApiKeyProbeResult } from './probe_uiam_api_key';
import { bulkMarkApiKeysForInvalidation } from '../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation';

jest.mock('./probe_uiam_api_key', () => ({
  probeUiamApiKey: jest.fn(),
}));
jest.mock('../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation', () => ({
  bulkMarkApiKeysForInvalidation: jest.fn().mockResolvedValue(undefined),
}));

const probeUiamApiKeyMock = jest.mocked(probeUiamApiKey);
const bulkMarkApiKeysForInvalidationMock = jest.mocked(bulkMarkApiKeysForInvalidation);

const encode = (id: string, secret: string) => Buffer.from(`${id}:${secret}`).toString('base64');
const esApiKey = (ruleId: string) => encode(`es-${ruleId}`, 'es-secret');
const oldUiamApiKey = (ruleId: string) => encode(`old-${ruleId}`, 'essu_old');
const newUiamApiKey = (ruleId: string) => encode(`new-${ruleId}`, 'essu_new');

const UNAUTHORIZED: UiamApiKeyProbeResult = {
  outcome: 'unauthorized',
  message: 'failed to authorize cloud API key for project [abc]',
};
const AUTHORIZED: UiamApiKeyProbeResult = { outcome: 'authorized' };

const createRule = (ruleId: string, attributes: Record<string, unknown> = {}) => ({
  id: ruleId,
  type: 'alert',
  version: `version-${ruleId}`,
  namespaces: ['space-a'],
  references: [],
  attributes: {
    name: ruleId,
    apiKey: esApiKey(ruleId),
    uiamApiKey: oldUiamApiKey(ruleId),
    ...attributes,
  },
});
type Rule = ReturnType<typeof createRule>;

/** Answers the test of a key by which key it is: the one on the rule, or the converted one. */
const mockProbes = ({
  oldKeys = UNAUTHORIZED,
  newKeys = AUTHORIZED,
}: {
  oldKeys?: UiamApiKeyProbeResult;
  newKeys?: UiamApiKeyProbeResult;
} = {}) => {
  probeUiamApiKeyMock.mockImplementation(async ({ uiamApiKey }) =>
    Buffer.from(uiamApiKey, 'base64').toString().startsWith('new-') ? newKeys : oldKeys
  );
};

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

const setup = ({ isServerless = true }: { isServerless?: boolean } = {}) => {
  const logger = loggingSystemMock.createLogger();
  const coreSetup = coreMock.createSetup();
  const coreStart = coreMock.createStart();
  const savedObjectsClient = savedObjectsClientMock.create();
  const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
  const uiamConvert = jest.fn();
  const closeFinder = jest.fn();
  const taskManagerSetup = taskManagerMock.createSetup();
  const taskManagerStart = taskManagerMock.createStart();
  const flag$ = new Subject<boolean>();

  coreSetup.getStartServices.mockResolvedValue([
    coreStart,
    { encryptedSavedObjects: { getClient: () => encryptedSavedObjectsClient } },
    {},
  ]);
  coreStart.savedObjects.getUnsafeInternalClient.mockReturnValue(savedObjectsClient);
  jest.mocked(coreStart.security.authc.apiKeys.uiam!.convert).mockImplementation(uiamConvert);
  coreStart.featureFlags.getBooleanValue$.mockReturnValue(flag$);

  savedObjectsClient.bulkUpdate.mockImplementation(async (objects) => ({
    saved_objects: objects.map(({ type, id, attributes }) => ({
      type,
      id,
      attributes,
      references: [],
    })),
  }));
  uiamConvert.mockImplementation(async (keys: string[]) => ({
    results: keys.map((key) => {
      const ruleId = Buffer.from(key, 'base64').toString().split(':')[0].replace('es-', '');
      return { status: 'success', id: `new-${ruleId}`, key: 'essu_new' };
    }),
  }));

  const mockRulePages = (...pages: Rule[][]) => {
    encryptedSavedObjectsClient.createPointInTimeFinderDecryptedAsInternalUser.mockResolvedValue({
      close: closeFinder,
      async *find() {
        for (const page of pages) {
          yield { saved_objects: page };
        }
      },
    } as never);
  };

  const task = new ReplaceRefusedUiamApiKeysTask({ logger, isServerless });
  task.register({
    core: coreSetup as unknown as CoreSetup<AlertingPluginsStart>,
    taskManager: taskManagerSetup,
  });

  const run = async (
    state: Record<string, unknown> = emptyState,
    // `null` leaves the feature flag to the test.
    { isFlagOn = true }: { isFlagOn?: boolean | null } = {}
  ) => {
    if (isFlagOn !== null) {
      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(isFlagOn);
      await flushPromises();
    }
    const [definitions] = taskManagerSetup.registerTaskDefinitions.mock.calls[0];
    const runner = definitions[TASK_TYPE].createTaskRunner({
      taskInstance: { state } as ConcreteTaskInstance,
      signal: new AbortController().signal,
    } as RunContext);
    return runner.run();
  };

  return {
    logger,
    task,
    coreStart,
    taskManagerSetup,
    taskManagerStart,
    flag$,
    savedObjectsClient,
    encryptedSavedObjectsClient,
    uiamConvert,
    closeFinder,
    mockRulePages,
    run,
  };
};

describe('ReplaceRefusedUiamApiKeysTask', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockProbes();
  });

  describe('register', () => {
    it('registers the task on serverless', () => {
      const { taskManagerSetup } = setup();

      expect(taskManagerSetup.registerTaskDefinitions).toHaveBeenCalledWith({
        [TASK_TYPE]: expect.objectContaining({ timeout: '15m' }),
      });
    });

    it('does not register the task outside serverless', () => {
      const { taskManagerSetup } = setup({ isServerless: false });

      expect(taskManagerSetup.registerTaskDefinitions).not.toHaveBeenCalled();
    });
  });

  describe('start', () => {
    it('does not read the feature flag outside serverless', async () => {
      const { task, coreStart, taskManagerStart } = setup({ isServerless: false });

      await task.start({ core: coreStart, taskManager: taskManagerStart });

      expect(coreStart.featureFlags.getBooleanValue$).not.toHaveBeenCalled();
    });

    it('schedules the task when the feature flag is on', async () => {
      const { task, coreStart, taskManagerStart, flag$ } = setup();

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(true);
      await flushPromises();

      expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
        REPLACE_REFUSED_UIAM_API_KEYS_FLAG,
        false
      );
      expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith({
        id: TASK_ID,
        taskType: TASK_TYPE,
        schedule: TASK_SCHEDULE,
        state: { done: false },
        params: {},
      });
    });

    it('removes a task left behind when the feature flag is off from the start', async () => {
      const { task, coreStart, taskManagerStart, flag$ } = setup();

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(false);
      await flushPromises();

      expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
      expect(taskManagerStart.removeIfExists).toHaveBeenCalledWith(TASK_ID);
    });

    it('removes the task when the feature flag is turned off', async () => {
      const { task, coreStart, taskManagerStart, flag$ } = setup();

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(true);
      await flushPromises();
      flag$.next(false);
      await flushPromises();

      expect(taskManagerStart.removeIfExists).toHaveBeenCalledWith(TASK_ID);
    });

    it('schedules the task again only after a pending removal has finished', async () => {
      const { task, coreStart, taskManagerStart, flag$ } = setup();
      let finishRemoval = () => {};
      taskManagerStart.removeIfExists.mockReturnValue(
        new Promise<void>((resolve) => {
          finishRemoval = resolve;
        })
      );

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(true);
      await flushPromises();
      flag$.next(false);
      flag$.next(true);
      await flushPromises();

      expect(taskManagerStart.removeIfExists).toHaveBeenCalledTimes(1);
      expect(taskManagerStart.ensureScheduled).toHaveBeenCalledTimes(1);

      finishRemoval();
      await flushPromises();

      expect(taskManagerStart.ensureScheduled).toHaveBeenCalledTimes(2);
    });

    it('logs an error when the task cannot be scheduled', async () => {
      const { task, coreStart, taskManagerStart, flag$, logger } = setup();
      taskManagerStart.ensureScheduled.mockRejectedValue(new Error('no task manager'));

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(true);
      await flushPromises();

      expect(logger.error).toHaveBeenCalledWith(
        `Error scheduling task ${TASK_TYPE}: no task manager`,
        expect.anything()
      );
    });

    it('stops following the feature flag once stopped', async () => {
      const { task, coreStart, taskManagerStart, flag$ } = setup();

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      task.stop();
      flag$.next(true);
      await flushPromises();

      expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('run', () => {
    it('does nothing once it is done', async () => {
      const { run, encryptedSavedObjectsClient } = setup();

      await expect(run({ done: true })).resolves.toEqual({ state: { done: true } });

      expect(
        encryptedSavedObjectsClient.createPointInTimeFinderDecryptedAsInternalUser
      ).not.toHaveBeenCalled();
    });

    it('does nothing and is not done when the feature flag is off', async () => {
      const { run, encryptedSavedObjectsClient } = setup();

      await expect(run(emptyState, { isFlagOn: false })).resolves.toEqual({
        state: { done: false },
      });

      expect(
        encryptedSavedObjectsClient.createPointInTimeFinderDecryptedAsInternalUser
      ).not.toHaveBeenCalled();
    });

    it('does nothing when the feature flag is turned off while the task is being scheduled', async () => {
      const { task, coreStart, taskManagerStart, flag$, run, encryptedSavedObjectsClient } =
        setup();
      taskManagerStart.ensureScheduled.mockReturnValue(new Promise(() => {}));

      await task.start({ core: coreStart, taskManager: taskManagerStart });
      flag$.next(true);
      flag$.next(false);
      await flushPromises();

      await expect(run(emptyState, { isFlagOn: null })).resolves.toEqual({
        state: { done: false },
      });

      expect(taskManagerStart.removeIfExists).not.toHaveBeenCalled();
      expect(
        encryptedSavedObjectsClient.createPointInTimeFinderDecryptedAsInternalUser
      ).not.toHaveBeenCalled();
    });

    it('leaves a rule alone when its UIAM API key is authorized', async () => {
      const { mockRulePages, run, uiamConvert, savedObjectsClient, closeFinder } = setup();
      mockRulePages([createRule('rule-1')]);
      mockProbes({ oldKeys: AUTHORIZED });

      await expect(run()).resolves.toEqual({ state: { done: true } });

      expect(uiamConvert).not.toHaveBeenCalled();
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
      expect(bulkMarkApiKeysForInvalidationMock).not.toHaveBeenCalled();
      expect(closeFinder).toHaveBeenCalledTimes(1);
    });

    it('leaves a rule alone when its UIAM API key does not authenticate', async () => {
      const { mockRulePages, run, uiamConvert } = setup();
      mockRulePages([createRule('rule-1')]);
      mockProbes({ oldKeys: { outcome: 'unauthenticated', message: 'revoked' } });

      await expect(run()).resolves.toEqual({ state: { done: true } });

      expect(uiamConvert).not.toHaveBeenCalled();
    });

    it('is not done when a UIAM API key could not be tested', async () => {
      const { mockRulePages, run, uiamConvert, logger } = setup();
      mockRulePages([createRule('rule-1')]);
      mockProbes({ oldKeys: { outcome: 'error', message: 'connection refused' } });

      await expect(run()).resolves.toEqual({ state: { done: false } });

      expect(uiamConvert).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'The UIAM API key of rule rule-1 could not be tested: connection refused',
        expect.anything()
      );
      expect(logger.warn).toHaveBeenCalledWith(
        `Task ${TASK_TYPE} will run again: 1 UIAM API keys tested, 0 replaced, 0 could not be replaced, 1 have to be tried again`,
        expect.anything()
      );
    });

    it('invalidates a converted key that could not be tested, and is not done', async () => {
      const { mockRulePages, run, savedObjectsClient } = setup();
      mockRulePages([createRule('rule-1')]);
      mockProbes({ newKeys: { outcome: 'error', message: 'connection refused' } });

      await expect(run()).resolves.toEqual({ state: { done: false } });

      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [newUiamApiKey('rule-1')] },
        expect.anything(),
        savedObjectsClient
      );
    });

    it('replaces a UIAM API key that is refused and invalidates it', async () => {
      const { mockRulePages, run, uiamConvert, savedObjectsClient, logger } = setup();
      mockRulePages([createRule('rule-1')]);

      await expect(run()).resolves.toEqual({ state: { done: true } });

      expect(uiamConvert).toHaveBeenCalledWith([esApiKey('rule-1')]);
      expect(savedObjectsClient.bulkUpdate).toHaveBeenCalledWith([
        {
          type: 'alert',
          id: 'rule-1',
          attributes: {
            name: 'rule-1',
            apiKey: esApiKey('rule-1'),
            uiamApiKey: newUiamApiKey('rule-1'),
            uiamApiKeyExternal: false,
          },
          version: 'version-rule-1',
          mergeAttributes: false,
          namespace: 'space-a',
        },
      ]);
      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledTimes(1);
      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [oldUiamApiKey('rule-1')] },
        expect.anything(),
        savedObjectsClient
      );
      expect(logger.info).toHaveBeenCalledWith(
        `Task ${TASK_TYPE} is done: 1 UIAM API keys tested, 1 replaced, 0 could not be replaced`,
        expect.anything()
      );
    });

    it('only tests the UIAM API keys that alerting manages', async () => {
      const { mockRulePages, run, uiamConvert } = setup();
      mockRulePages([
        createRule('rule-1'),
        createRule('rule-2', { apiKeyCreatedByUser: true }),
        createRule('rule-3', { uiamApiKeyExternal: true }),
        createRule('rule-4', { uiamApiKey: undefined }),
        createRule('rule-5', { apiKey: undefined }),
        createRule('rule-6', { uiamApiKey: 'essu_raw_secret' }),
      ]);

      await run();

      expect(probeUiamApiKeyMock).toHaveBeenCalledTimes(2);
      expect(uiamConvert).toHaveBeenCalledWith([esApiKey('rule-1')]);
    });

    it('handles every page of rules', async () => {
      const { mockRulePages, run, uiamConvert } = setup();
      mockRulePages([createRule('rule-1')], [createRule('rule-2')]);

      await run();

      expect(uiamConvert).toHaveBeenCalledTimes(2);
      expect(uiamConvert).toHaveBeenLastCalledWith([esApiKey('rule-2')]);
    });

    it('does not update a rule when UIAM refuses to convert its key', async () => {
      const { mockRulePages, run, uiamConvert, savedObjectsClient, logger } = setup();
      mockRulePages([createRule('rule-1')]);
      uiamConvert.mockResolvedValue({
        results: [{ status: 'failed', code: '0xBE2B58', message: 'not a member', resource: null }],
      });

      await expect(run()).resolves.toEqual({ state: { done: true } });

      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
      expect(bulkMarkApiKeysForInvalidationMock).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Error converting the API key of rule rule-1 (0xBE2B58): not a member',
        expect.anything()
      );
    });

    it('does not write a converted key that is refused too, and invalidates it', async () => {
      const { mockRulePages, run, savedObjectsClient, logger } = setup();
      mockRulePages([createRule('rule-1')]);
      mockProbes({ newKeys: UNAUTHORIZED });

      await expect(run()).resolves.toEqual({ state: { done: true } });

      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [newUiamApiKey('rule-1')] },
        expect.anything(),
        savedObjectsClient
      );
      expect(logger.warn).toHaveBeenCalledWith(
        `The UIAM API key converted for rule rule-1 was not accepted (unauthorized): ${UNAUTHORIZED.message}`,
        expect.anything()
      );
    });

    it('tests a converted key again when it does not authenticate at first', async () => {
      const { mockRulePages, run } = setup();
      mockRulePages([createRule('rule-1')]);

      await run();

      expect(probeUiamApiKeyMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          uiamApiKey: newUiamApiKey('rule-1'),
          retriesWhenUnauthenticated: 3,
          retryDelayMs: 1000,
        })
      );
    });

    it('invalidates the converted key, and keeps the old one, when the rule is not updated', async () => {
      const { mockRulePages, run, savedObjectsClient } = setup();
      mockRulePages([createRule('rule-1'), createRule('rule-2')]);
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            type: 'alert',
            id: 'rule-1',
            attributes: {},
            references: [],
            error: { error: 'Conflict', message: 'version conflict', statusCode: 409 },
          },
          { type: 'alert', id: 'rule-2', attributes: {}, references: [] },
        ],
      });

      const result = await run();

      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [newUiamApiKey('rule-1'), oldUiamApiKey('rule-2')] },
        expect.anything(),
        savedObjectsClient
      );
      // The rule changed while its key was converted, so the next run tries it again.
      expect(result).toEqual({ state: { done: false } });
    });

    it('is done when a rule cannot be updated for another reason than a conflict', async () => {
      const { mockRulePages, run, savedObjectsClient } = setup();
      mockRulePages([createRule('rule-1')]);
      savedObjectsClient.bulkUpdate.mockResolvedValue({
        saved_objects: [
          {
            type: 'alert',
            id: 'rule-1',
            attributes: {},
            references: [],
            error: { error: 'Not Found', message: 'not found', statusCode: 404 },
          },
        ],
      });

      const result = await run();

      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [newUiamApiKey('rule-1')] },
        expect.anything(),
        savedObjectsClient
      );
      expect(result).toEqual({ state: { done: true } });
    });

    it('invalidates the refused converted keys even when the update of the rules throws', async () => {
      const { mockRulePages, run, savedObjectsClient } = setup();
      mockRulePages([createRule('rule-1'), createRule('rule-2')]);
      probeUiamApiKeyMock.mockImplementation(async ({ uiamApiKey }) =>
        uiamApiKey === newUiamApiKey('rule-2') ? AUTHORIZED : UNAUTHORIZED
      );
      savedObjectsClient.bulkUpdate.mockRejectedValue(new Error('timeout'));

      await expect(run()).rejects.toThrow('timeout');

      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledTimes(1);
      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [newUiamApiKey('rule-1')] },
        expect.anything(),
        savedObjectsClient
      );
    });

    it('invalidates no key and is not done when the update of the rules throws', async () => {
      const { mockRulePages, run, savedObjectsClient, closeFinder } = setup();
      mockRulePages([createRule('rule-1')]);
      savedObjectsClient.bulkUpdate.mockRejectedValue(new Error('timeout'));

      await expect(run()).rejects.toThrow('timeout');

      expect(bulkMarkApiKeysForInvalidationMock).not.toHaveBeenCalled();
      expect(closeFinder).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['not for every key', { results: [] }],
      ['nothing', null],
    ])('throws when UIAM answers %s', async (_, response) => {
      const { mockRulePages, run, uiamConvert } = setup();
      mockRulePages([createRule('rule-1')]);
      uiamConvert.mockResolvedValue(response);

      await expect(run()).rejects.toThrow('The UIAM convert API did not answer for every API key');
      expect(bulkMarkApiKeysForInvalidationMock).not.toHaveBeenCalled();
    });

    it('invalidates the keys of an answer that is too short', async () => {
      const { mockRulePages, run, uiamConvert, savedObjectsClient } = setup();
      mockRulePages([createRule('rule-1'), createRule('rule-2')]);
      uiamConvert.mockResolvedValue({
        results: [{ status: 'success', id: 'new-id', key: 'essu_new' }],
      });

      await expect(run()).rejects.toThrow('The UIAM convert API did not answer for every API key');

      expect(bulkMarkApiKeysForInvalidationMock).toHaveBeenCalledWith(
        { apiKeys: [Buffer.from('new-id:essu_new').toString('base64')] },
        expect.anything(),
        savedObjectsClient
      );
      expect(savedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });
  });
});
