/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sortBy } from 'lodash';
import type { BulkRequest, BulkResponse } from '@elastic/elasticsearch/lib/api/types';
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
import type { RulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { getRuleMock } from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import type { RuleAlertType } from '../../../../rule_schema';
import { RULE_SEARCH_FORMAT_VERSION } from './rule_search_document';
import { ruleSearchDocumentId } from './rule_search_index';
import { SYNC_CHUNK_SIZE } from './rule_search_sync';
import type { RuleSearchSyncState } from './rule_search_sync_task';
import {
  RULE_SEARCH_SYNC_TASK_TYPE,
  registerRuleSearchSyncTask,
  ruleSearchSyncTaskId,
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
      name: `Rule ${i}`,
      updatedAt: new Date(T0 + i),
    })
  );

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  '>=': (a, b) => a >= b,
  '>': (a, b) => a > b,
  '<=': (a, b) => a <= b,
};

const createRulesClient = (rules: RuleAlertType[], onRead: () => void): RulesClientMock => {
  const rulesClient = rulesClientMock.create();
  rulesClient.find.mockImplementation(async ({ options } = {}) => {
    onRead();
    const filter = typeof options?.filter === 'string' ? options.filter : '';
    const times = [...filter.matchAll(/alert\.attributes\.updatedAt (>=|>|<=) "([^"]+)"/g)];
    const ids = [...filter.matchAll(/alert\.id: \("alert:([^"]+)"\)/g)].map(([, id]) => id);
    const matching = sortBy(
      rules.filter(
        ({ id, updatedAt }) =>
          (ids.length === 0 || ids.includes(id)) &&
          times.every(([, op, time]) => COMPARE[op](updatedAt.getTime(), Date.parse(time)))
      ),
      ({ updatedAt }) => updatedAt.getTime()
    );
    const perPage = options?.perPage ?? 10;
    const data = matching.slice(0, perPage);
    const last = data[data.length - 1];
    return {
      page: 1,
      perPage,
      total: matching.length,
      data,
      searchAfter: last ? [last.updatedAt.getTime()] : undefined,
    };
  });
  return rulesClient;
};

const createBulkResponse =
  (failRuleId?: string) =>
  async ({ operations = [] }: BulkRequest): Promise<BulkResponse> => {
    const failId = failRuleId && ruleSearchDocumentId(SPACE_ID, failRuleId);
    const actions = (operations as Array<Record<string, { _id: string }>>).filter(
      (operation) => 'index' in operation || 'update' in operation
    );
    return {
      errors: false,
      took: 1,
      items: actions.map(({ index, update }) => {
        const { _id } = index ?? update;
        return _id === failId
          ? {
              index: {
                _index: 'i',
                _id,
                status: 400,
                error: { type: 'document_parsing_exception', reason: 'bad text' },
              },
            }
          : { index: { _index: 'i', _id, status: 200 } };
      }),
    };
  };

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
  let now: number;
  let advanceClockOnRead: boolean;

  const setup = async (rules: RuleAlertType[]) => {
    const core = coreMock.createStart();
    const alerting = alertsMock.createStart();
    const rulesClient = createRulesClient(rules, () => {
      if (advanceClockOnRead) {
        now += BUDGET_MS + 1;
      }
    });
    alerting.getRulesClientWithRequest.mockResolvedValue(rulesClient);

    const esClient = core.elasticsearch.client.asInternalUser as ElasticsearchClientMock;
    esClient.indices.exists.mockResolvedValue(true);
    esClient.mget.mockImplementation(async (params) => ({
      docs: (params?.ids as string[]).map((_id) => ({ _index: 'i', _id, found: false })),
    }));
    esClient.bulk.mockImplementation(createBulkResponse());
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

    const run = async (state: RuleSearchSyncState) => {
      const taskInstance: ConcreteTaskInstance = {
        id: ruleSearchSyncTaskId(SPACE_ID),
        taskType: RULE_SEARCH_SYNC_TASK_TYPE,
        params: {},
        state,
        status: TaskStatus.Running,
        attempts: 0,
        ownerId: null,
        runAt: new Date(now),
        scheduledAt: new Date(now),
        startedAt: new Date(now),
        retryAt: null,
      };
      const result = await createTaskRunner({
        taskInstance,
        fakeRequest: httpServerMock.createKibanaRequest({ spaceId: SPACE_ID }),
        signal: new AbortController().signal,
        executionUuid: 'execution-1',
        setCustomTaskRunEventFields: jest.fn(),
      }).run();
      const {
        state: nextState,
        runAt,
        shouldDeleteTask,
      } = result as {
        state: RuleSearchSyncState;
        runAt?: Date;
        shouldDeleteTask?: boolean;
      };
      return { state: nextState, runAt, shouldDeleteTask };
    };

    return { run, rulesClient, esClient, spaces };
  };

  beforeEach(() => {
    now = NOW;
    advanceClockOnRead = false;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('stops at the time budget and the next run continues from its resume point', async () => {
    const rules = buildRules(SYNC_CHUNK_SIZE + 50);
    const { run, rulesClient } = await setup(rules);
    const lastOfFirstChunk = iso(T0 + SYNC_CHUNK_SIZE - 1);

    advanceClockOnRead = true;
    const first = await run(syncedState());

    expect(first.state.resume).toEqual({ updatedAt: lastOfFirstChunk });
    expect(first.state.since).toBe(iso(T0 - 1));
    expect(first.state.lastRun?.read).toBe(SYNC_CHUNK_SIZE);
    expect(first.runAt).toEqual(expect.any(Date));

    advanceClockOnRead = false;
    rulesClient.find.mockClear();
    const secondStartedAt = now;
    const second = await run(first.state);

    expect(rulesClient.find.mock.calls[0][0]?.options?.filter).toContain(
      `alert.attributes.updatedAt >= "${lastOfFirstChunk}"`
    );
    expect(second.state.resume).toBeUndefined();
    expect(second.state.since).toBe(iso(secondStartedAt - LOOKBACK_MS));
    // The last rule of the first chunk is read again, and its document is written again.
    expect(second.state.lastRun?.read).toBe(rules.length - SYNC_CHUNK_SIZE + 1);
    expect(second.runAt).toBeUndefined();
  });

  it('deletes the documents of deleted rules at the end of a full walk', async () => {
    const rules = buildRules(3);
    const { run, esClient } = await setup(rules);
    rules.splice(1, 1);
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

  it('does not delete documents in a run with only the incremental walk', async () => {
    const { run, esClient } = await setup(buildRules(3));

    await run(syncedState());

    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });

  it.each([
    [0, 30_000],
    [2, 120_000],
    [10, 600_000],
  ])('backs off after %i errors in a row: next run in %i ms', async (errorsBefore, delayMs) => {
    const { run, esClient } = await setup(buildRules(3));
    esClient.bulk.mockRejectedValue(new Error('inference service unavailable'));

    const { state, runAt } = await run(syncedState({ errors: errorsBefore }));

    expect(state.errors).toBe(errorsBefore + 1);
    expect(state.lastRun?.error).toBe('inference service unavailable');
    // The walk stops before the chunk that failed, so the next run reads it again.
    expect(state.since).toBe(iso(T0 - 1));
    expect(state.resume).toEqual({ updatedAt: iso(T0 - 1) });
    expect(runAt).toEqual(new Date(NOW + delayMs));
  });

  it('resets the error count after a good run', async () => {
    const { run } = await setup(buildRules(3));

    const { state, runAt } = await run(syncedState({ errors: 3 }));

    expect(state.errors).toBe(0);
    expect(state.lastRun?.error).toBeUndefined();
    expect(runAt).toBeUndefined();
  });

  it('deletes the documents and the task of a space that does not exist', async () => {
    const { run, esClient, spaces, rulesClient } = await setup(buildRules(3));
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
    expect(rulesClient.find).not.toHaveBeenCalled();
  });

  it('counts the attempts of a failed rule in each run, and drops it when it syncs', async () => {
    const { run, esClient } = await setup(buildRules(3));
    esClient.bulk.mockImplementation(createBulkResponse('id-1'));

    const first = await run(initialState());
    expect(first.state.failed).toEqual([{ id: 'id-1', error: 'bad text', attempts: 1 }]);
    expect(first.state.lastRun).toMatchObject({ read: 3, written: 2 });

    const second = await run(first.state);
    expect(second.state.failed).toEqual([{ id: 'id-1', error: 'bad text', attempts: 2 }]);
    // Only the failed rule is read again: the incremental walk has no new changes.
    expect(second.state.lastRun).toMatchObject({ read: 1, written: 0 });

    esClient.bulk.mockImplementation(createBulkResponse());
    const third = await run(second.state);
    expect(third.state.failed).toEqual([]);
    expect(third.state.lastRun).toMatchObject({ read: 1, written: 1 });
  });
});
