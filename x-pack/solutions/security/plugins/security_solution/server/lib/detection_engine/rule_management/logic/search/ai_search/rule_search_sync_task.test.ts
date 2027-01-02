/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkResponse } from '@elastic/elasticsearch/lib/api/types';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  loggingSystemMock,
  savedObjectsRepositoryMock,
} from '@kbn/core/server/mocks';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { alertsMock } from '@kbn/alerting-plugin/server/mocks';
import { rulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  getEmptyFindResult,
  getFindResultWithMultiHits,
  getRuleMock,
} from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import type { RuleAlertType } from '../../../../rule_schema';
import { RULE_SEARCH_FORMAT_VERSION } from './rule_search_document';
import { syncPrebuiltRuleSearch } from './prebuilt_rule_search_sync';
import { SYNC_CHUNK_SIZE } from './rule_search_sync';
import type { RuleSearchSyncState } from './rule_search_sync_task';
import {
  RULE_SEARCH_SYNC_TASK_TYPE,
  registerRuleSearchSyncTask,
  scheduleRuleSearchSyncTask,
  stateSchemaByVersion,
} from './rule_search_sync_task';

jest.mock('./prebuilt_rule_search_sync', () => ({
  syncPrebuiltRuleSearch: jest.fn().mockResolvedValue({
    rulesCompared: 0,
    documentsWritten: 0,
    documentsVersionUpdated: 0,
    documentsDeleted: 0,
    modelCalls: 0,
    catalogHash: 'catalog-hash',
  }),
}));

const SPACE_ID = 'space-a';
const T0 = Date.parse('2026-12-01T00:00:00.000Z');
const NOW = T0 + 24 * 60 * 60_000;
const BUDGET_MS = 60_000;
const LOOKBACK_MS = 5 * 60_000;

const iso = (time: number) => new Date(time).toISOString();

const buildRules = (count: number): RuleAlertType[] =>
  Array.from({ length: count }, (_, i) =>
    getRuleMock(getQueryRuleParams({ ruleId: `rule-${i}` }), {
      id: `id-${i}`,
      updatedAt: new Date(T0 + i),
    })
  );

const slowRead = (data: RuleAlertType[]) => async () => {
  jest.setSystemTime(NOW + BUDGET_MS + 1);
  return {
    ...getFindResultWithMultiHits({ data }),
    searchAfter: [data[data.length - 1].updatedAt.getTime()],
  };
};

const bulkResponse = (count: number, failedIndex?: number): BulkResponse => ({
  errors: failedIndex !== undefined,
  took: 1,
  items: Array.from({ length: count }, (_, index) => ({
    index:
      index === failedIndex
        ? {
            _index: 'i',
            status: 400,
            error: { type: 'document_parsing_exception', reason: 'bad text' },
          }
        : { _index: 'i', status: 200 },
  })),
});

const initialState = (state: Partial<RuleSearchSyncState> = {}): RuleSearchSyncState => ({
  ...(stateSchemaByVersion[2].up(stateSchemaByVersion[1].up({})) as RuleSearchSyncState),
  ...state,
});

const syncedState = (state: Partial<RuleSearchSyncState> = {}): RuleSearchSyncState =>
  initialState({
    since: iso(T0 - 1),
    lastFullWalkStartedAt: iso(NOW - 60_000),
    formatVersion: RULE_SEARCH_FORMAT_VERSION,
    firstSyncComplete: true,
    ...state,
  });

describe('rule search sync task', () => {
  const setup = (rules = buildRules(1)) => {
    const core = coreMock.createStart();
    const alerting = alertsMock.createStart();
    const rulesClient = rulesClientMock.create();
    rulesClient.find.mockImplementation(async ({ options } = {}) =>
      options?.perPage === 0 ? getEmptyFindResult() : getFindResultWithMultiHits({ data: rules })
    );
    alerting.getRulesClientWithRequest.mockResolvedValue(rulesClient);

    const esClient = core.elasticsearch.client.asInternalUser as ElasticsearchClientMock;
    esClient.indices.exists.mockResolvedValue(true);
    esClient.mget.mockImplementation(async (params) => ({
      docs: (params?.ids as string[]).map((_id) => ({ _index: 'i', _id, found: false })),
    }));
    esClient.bulk.mockImplementation(async ({ operations = [] }) =>
      bulkResponse(operations.length / 2)
    );
    esClient.deleteByQuery.mockResolvedValue({ deleted: 0 });
    const spaces = savedObjectsRepositoryMock.create();
    core.savedObjects.createInternalRepository.mockReturnValue(spaces);

    const taskManager = taskManagerMock.createSetup();
    registerRuleSearchSyncTask({
      taskManager,
      getStartServices: jest.fn().mockResolvedValue([core, { alerting }, {}]),
      logger: loggingSystemMock.createLogger(),
    });
    const [[definitions]] = taskManager.registerTaskDefinitions.mock.calls;
    const { createTaskRunner } = definitions[RULE_SEARCH_SYNC_TASK_TYPE];

    const controller = new AbortController();
    const run = (state: RuleSearchSyncState) =>
      createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: taskManagerMock.createTask({ state }),
          fakeRequest: httpServerMock.createKibanaRequest({ spaceId: SPACE_ID }),
          signal: controller.signal,
        })
      ).run() as Promise<{ state: RuleSearchSyncState; runAt?: Date; shouldDeleteTask?: boolean }>;

    return { run, esClient, spaces, controller, find: rulesClient.find };
  };

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('schedules a recurring task for the request space with the user request', async () => {
    const taskManager = taskManagerMock.createStart();
    const request = httpServerMock.createKibanaRequest({ spaceId: SPACE_ID });

    await scheduleRuleSearchSyncTask(taskManager, request);

    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `security:rule-search-sync:${SPACE_ID}`,
        taskType: RULE_SEARCH_SYNC_TASK_TYPE,
        schedule: { interval: '5m' },
        state: initialState(),
      }),
      { request }
    );
  });

  it('retains the failed rules when a service error interrupts their retry', async () => {
    const { run, esClient } = setup();
    const failed = [{ id: 'id-0', error: 'bad text', attempts: 2 }];
    esClient.bulk.mockRejectedValueOnce(new Error('service unavailable'));

    const { state } = await run(syncedState({ failed }));

    expect(state.lastRun?.error).toBe('service unavailable');
    expect(state.failed).toEqual(failed);
  });

  it('counts a failure only once when both walks encounter the same rule', async () => {
    const { run, esClient } = setup();
    esClient.bulk.mockResolvedValue(bulkResponse(1, 0));

    const { state } = await run(syncedState({ lastFullWalkStartedAt: iso(T0) }));

    expect(esClient.bulk).toHaveBeenCalledTimes(2);
    expect(state.failed).toEqual([{ id: 'id-0', error: 'bad text', attempts: 1 }]);
  });

  it('defers the incremental walk when retries consume the budget', async () => {
    const { run, esClient, find } = setup();
    find.mockImplementationOnce(slowRead(buildRules(1)));
    const failed = [{ id: 'id-0', error: 'bad text', attempts: 1 }];

    const { state, runAt } = await run(syncedState({ failed }));

    expect(esClient.mget).toHaveBeenCalledTimes(1);
    expect(state.failed).toEqual([]);
    expect(state.resume).toEqual({ updatedAt: iso(T0 - 1) });
    expect(runAt).toEqual(expect.any(Date));
  });

  it('stops before cleanup if the task is aborted during the full walk', async () => {
    const { run, esClient, controller } = setup();
    esClient.bulk.mockImplementationOnce(async () => {
      controller.abort();
      return bulkResponse(1);
    });

    const { state } = await run(initialState());

    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    expect(state.firstSyncComplete).toBe(false);
  });

  it('stops at the time budget and the next run continues from its resume point', async () => {
    const rules = buildRules(SYNC_CHUNK_SIZE + 50);
    const { run, find } = setup(rules.slice(SYNC_CHUNK_SIZE - 1));
    const lastOfFirstChunk = iso(T0 + SYNC_CHUNK_SIZE - 1);

    find.mockImplementationOnce(slowRead(rules.slice(0, SYNC_CHUNK_SIZE)));
    const first = await run(syncedState());

    expect(first.state.resume).toEqual({ updatedAt: lastOfFirstChunk });
    expect(first.state.since).toBe(iso(T0 - 1));
    expect(first.state.lastRun?.read).toBe(SYNC_CHUNK_SIZE);
    expect(first.runAt).toEqual(expect.any(Date));

    find.mockClear();
    const secondStartedAt = Date.now();
    const second = await run(first.state);

    expect(find.mock.calls[0][0]?.options?.filter).toContain(
      `alert.attributes.updatedAt >= "${lastOfFirstChunk}"`
    );
    expect(second.state.resume).toBeUndefined();
    expect(second.state.since).toBe(iso(secondStartedAt - LOOKBACK_MS));
    // Both chunks include the rule at the resume point.
    expect(second.state.lastRun?.read).toBe(rules.length - SYNC_CHUNK_SIZE + 1);
    expect(second.runAt).toBeUndefined();
  });

  it('deletes the documents of deleted rules at the end of a full walk', async () => {
    const [first, , third] = buildRules(3);
    const { run, esClient } = setup([first, third]);
    esClient.deleteByQuery.mockResolvedValue({ deleted: 1 });

    const { state } = await run(initialState());

    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(esClient.deleteByQuery.mock.calls[0][0].query).toEqual({
      bool: {
        filter: [{ term: { type: 'rule' } }, { term: { space_id: SPACE_ID } }],
        must_not: [{ terms: { rule_uuid: ['id-0', 'id-2'] } }],
      },
    });
    expect(state).toMatchObject({
      full: undefined,
      lastFullWalkStartedAt: iso(NOW),
      firstSyncComplete: true,
      lastRun: { read: 2, written: 2, deleted: 1 },
    });
  });

  it.each([
    [0, 30_000],
    [2, 120_000],
    [10, 600_000],
  ])('backs off after %i errors in a row: next run in %i ms', async (errorsBefore, delayMs) => {
    const { run, esClient } = setup();
    esClient.bulk.mockRejectedValue(new Error('inference service unavailable'));

    const { state, runAt } = await run(syncedState({ errors: errorsBefore }));

    expect(state.errors).toBe(errorsBefore + 1);
    expect(state.lastRun?.error).toBe('inference service unavailable');
    expect(state.since).toBe(iso(T0 - 1));
    expect(state.resume).toEqual({ updatedAt: iso(T0 - 1) });
    expect(runAt).toEqual(new Date(NOW + delayMs));
  });

  it('schedules the next run for now when the catalog copy is incomplete', async () => {
    const { run } = setup([]);
    jest.mocked(syncPrebuiltRuleSearch).mockResolvedValueOnce({
      rulesCompared: 0,
      documentsWritten: 0,
      documentsVersionUpdated: 0,
      documentsDeleted: 0,
      modelCalls: 0,
    });

    const { runAt, state } = await run(syncedState({ catalogHash: 'old-hash' }));

    expect(runAt).toEqual(new Date(NOW));
    expect(state.catalogHash).toBeUndefined();
  });

  it('passes no previous catalog hash on a full walk', async () => {
    const { run } = setup([]);

    await run(initialState({ catalogHash: 'old-hash' }));

    expect(syncPrebuiltRuleSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ previousHash: undefined })
    );
  });

  it('resets errors after an incremental walk without deleting documents', async () => {
    const { run, esClient, find } = setup();

    const { state, runAt } = await run(syncedState({ errors: 3 }));

    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    expect(find.mock.calls.at(-1)?.[0]?.options).toMatchObject({
      filter: expect.stringContaining(`alert.attributes.updatedAt > "${iso(NOW)}"`),
      perPage: 0,
    });
    expect(state.errors).toBe(0);
    expect(state.lastRun?.error).toBeUndefined();
    expect(runAt).toBeUndefined();
  });

  it('deletes the documents and the task of a space that does not exist', async () => {
    const { run, esClient, spaces, find } = setup();
    spaces.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('space', SPACE_ID)
    );
    const state = syncedState();

    const result = await run(state);

    expect(result).toEqual({ state, runAt: undefined, shouldDeleteTask: true });
    expect(esClient.deleteByQuery.mock.calls[0][0].query).toEqual({
      bool: {
        filter: [{ term: { type: 'rule' } }, { term: { space_id: SPACE_ID } }],
        must_not: [{ terms: { rule_uuid: [] } }],
      },
    });
    expect(find).not.toHaveBeenCalled();
  });

  it('counts the attempts of a failed rule in each run, and drops it when it syncs', async () => {
    const rules = buildRules(3);
    const { run, esClient, find } = setup(rules);
    esClient.bulk
      .mockResolvedValueOnce(bulkResponse(3, 1))
      .mockResolvedValueOnce(bulkResponse(1, 0));

    const first = await run(initialState());
    expect(first.state.failed).toEqual([{ id: 'id-1', error: 'bad text', attempts: 1 }]);
    expect(first.state.lastRun).toMatchObject({ read: 3, written: 2 });

    const retry = getFindResultWithMultiHits({ data: [rules[1]] });
    find.mockClear().mockResolvedValue(getEmptyFindResult()).mockResolvedValueOnce(retry);
    const second = await run(first.state);
    expect(find.mock.calls[0][0]?.options?.filter).toContain('alert.id: ("alert:id-1")');
    expect(second.state.failed).toEqual([{ id: 'id-1', error: 'bad text', attempts: 2 }]);
    // Only the failed rule is read again: the incremental walk has no new changes.
    expect(second.state.lastRun).toMatchObject({ read: 1, written: 0 });

    find.mockResolvedValueOnce(retry);
    const third = await run(second.state);
    expect(third.state.failed).toEqual([]);
    expect(third.state.lastRun).toMatchObject({ read: 1, written: 1 });
  });
});
