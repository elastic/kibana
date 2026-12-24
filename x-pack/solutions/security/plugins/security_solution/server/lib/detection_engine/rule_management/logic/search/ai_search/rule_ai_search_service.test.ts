/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { rulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-server-mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { TaskAlreadyRunningError, TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { createProductFeaturesServiceMock } from '../../../../../product_features_service/mocks';
import {
  getEmptyFindResult,
  getFindResultWithMultiHits,
  getRuleMock,
} from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import { RULE_SEARCH_INDEX, RULE_SEARCH_RERANK_MODEL } from './rule_search_index';
import { RuleAiSearchError } from './errors';
import { RuleAiSearchService } from './rule_ai_search_service';
import { emptySyncCounts } from './rule_search_sync';
import type { RuleSearchSyncState } from './rule_search_sync_task';
import {
  RULE_SEARCH_SYNC_TASK_TYPE,
  ruleSearchSyncTaskId,
  stateSchemaByVersion,
} from './rule_search_sync_task';

const SPACE_ID = 'space-a';
const TASK_ID = ruleSearchSyncTaskId(SPACE_ID);
const RUN_AT = new Date('2026-12-24T10:05:00.000Z');

const buildTask = (
  state: Partial<RuleSearchSyncState> = {},
  status: TaskStatus = TaskStatus.Idle
) =>
  taskManagerMock.createTask({
    id: TASK_ID,
    taskType: RULE_SEARCH_SYNC_TASK_TYPE,
    state: { ...stateSchemaByVersion[1].up({}), ...state },
    status,
    runAt: RUN_AT,
    userScope: { apiKeyId: 'key-1', apiKeyCreatedByUser: false, userName: 'admin-user' },
  });

describe('RuleAiSearchService', () => {
  const request = httpServerMock.createKibanaRequest({ spaceId: SPACE_ID });
  let core: ReturnType<typeof coreMock.createStart>;
  let esClient: ElasticsearchClientMock;
  let licensing: ReturnType<typeof licensingMock.createStart>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let productFeaturesService: ReturnType<typeof createProductFeaturesServiceMock>;
  let service: RuleAiSearchService;

  beforeEach(() => {
    core = coreMock.createStart();
    esClient = core.elasticsearch.client.asInternalUser as ElasticsearchClientMock;
    esClient.inference.get.mockResolvedValue({ endpoints: [] });
    esClient.deleteByQuery.mockResolvedValue({ deleted: 0 });
    licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(
      licenseMock.createLicense({ license: { type: 'enterprise' } })
    );
    taskManager = taskManagerMock.createStart();
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', TASK_ID)
    );
    taskManager.bulkUpdateState.mockResolvedValue({ tasks: [], errors: [] });
    taskManager.runSoon.mockResolvedValue({ id: TASK_ID, forced: false });

    productFeaturesService = createProductFeaturesServiceMock();
    service = new RuleAiSearchService({
      logger: loggingSystemMock.createLogger(),
      productFeaturesService,
    });
    service.start({ core, licensing, taskManager });
  });

  describe('getStatus', () => {
    it('says AI search is off when the space has no task', async () => {
      const status = await service.getStatus(request);

      expect(taskManager.get).toHaveBeenCalledWith(TASK_ID);
      expect(status).toEqual({
        unavailable_reason: undefined,
        enabled: false,
        first_sync_complete: false,
        first_sync_failed: false,
        sync_in_progress: false,
        failed_rules: [],
      });
    });

    it('reads the status from the task of the space', async () => {
      taskManager.get.mockResolvedValue(
        buildTask({
          firstSyncComplete: true,
          full: { startedAt: '2026-12-24T10:00:00.000Z', rulesRead: 400 },
          lastRun: {
            startedAt: '2026-12-24T10:00:00.000Z',
            durationMs: 1200,
            read: 30,
            skipped: 20,
            timeUpdated: 4,
            written: 6,
            modelCalls: 1,
            deleted: 2,
          },
        })
      );

      const status = await service.getStatus(request);

      expect(status).toEqual({
        unavailable_reason: undefined,
        enabled: true,
        enabled_by: 'admin-user',
        state: 'ready',
        first_sync_complete: true,
        first_sync_failed: false,
        sync_in_progress: false,
        last_run: {
          started_at: '2026-12-24T10:00:00.000Z',
          duration_ms: 1200,
          rules_written: 6,
          rules_time_updated: 4,
          model_calls: 1,
          error: undefined,
        },
        full_sync: { rules_read: 400 },
        failed_rules: [],
        next_run_at: RUN_AT.toISOString(),
      });
    });

    it.each([true, false])(
      'reports catalog_sync_complete as %s from the task',
      async (complete) => {
        taskManager.get.mockResolvedValue(
          buildTask({ firstSyncComplete: !complete, catalogSyncComplete: complete })
        );

        const status = await service.getStatus(request);

        expect(status.catalog_sync_complete).toBe(complete);
      }
    );

    it('says a first sync failed and gives no next run while a run is in progress', async () => {
      taskManager.get.mockResolvedValue(
        buildTask(
          {
            lastRun: {
              startedAt: '2026-12-24T10:00:00.000Z',
              durationMs: 10,
              ...emptySyncCounts(),
              deleted: 0,
              error: 'inference service unavailable',
            },
          },
          TaskStatus.Running
        )
      );

      const status = await service.getStatus(request);

      expect(status).toMatchObject({
        enabled: true,
        state: 'error',
        first_sync_complete: false,
        first_sync_failed: true,
        sync_in_progress: true,
        next_run_at: undefined,
      });
    });

    it('reads the task when the license is too low, so an admin can turn AI search off', async () => {
      licensing.getLicense.mockResolvedValue(
        licenseMock.createLicense({ license: { type: 'basic' } })
      );
      taskManager.get.mockResolvedValue(buildTask({ firstSyncComplete: true }));

      const status = await service.getStatus(request);

      expect(status).toMatchObject({ unavailable_reason: 'license', enabled: true });
    });

    it('gives the reason models_missing when an inference endpoint does not exist', async () => {
      esClient.inference.get.mockRejectedValue(
        Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
      );

      const status = await service.getStatus(request);

      expect(status).toMatchObject({ unavailable_reason: 'models_missing', enabled: false });
    });

    it('shows only the rules that failed 3 times or more', async () => {
      taskManager.get.mockResolvedValue(
        buildTask({
          failed: [
            { id: 'rule-1', error: 'bad text', attempts: 1 },
            { id: 'rule-2', error: 'bad text', attempts: 2 },
            { id: 'rule-3', error: 'bad text', attempts: 3 },
            { id: 'rule-4', error: 'bad text', attempts: 5 },
          ],
        })
      );

      const { failed_rules: failedRules } = await service.getStatus(request);

      expect(failedRules).toEqual([
        { id: 'rule-3', error: 'bad text', attempts: 3 },
        { id: 'rule-4', error: 'bad text', attempts: 5 },
      ]);
    });
  });

  describe('searchPrebuiltRuleAssets', () => {
    it('gives the unavailable error until the catalog copy of the space is complete', async () => {
      taskManager.get.mockResolvedValue(
        buildTask({ firstSyncComplete: true, catalogSyncComplete: false })
      );

      await expect(
        service.searchPrebuiltRuleAssets({
          request,
          spaceId: SPACE_ID,
          term: 'credential access',
          ruleIds: ['rule-a'],
        })
      ).rejects.toMatchObject({ statusCode: 503, reason: 'unavailable' });
      expect(taskManager.get).toHaveBeenCalledWith(TASK_ID);
    });
  });

  describe('enable', () => {
    it('requires the product feature even with an Enterprise license', async () => {
      jest.spyOn(productFeaturesService, 'isEnabled').mockReturnValue(false);

      await expect(service.enable(request)).rejects.toMatchObject({
        statusCode: 503,
        message: 'AI search is not available: license',
      });
      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });

    it.each(['NO_DEFAULT_CONNECTOR', 'NO_DEFAULT_MODEL'])(
      'skips model checks and scheduling when AI features are off (%s)',
      async (connector) => {
        const uiSettings = uiSettingsServiceMock.createClient();
        uiSettings.get.mockResolvedValueOnce(connector).mockResolvedValueOnce(true);
        core.uiSettings.asScopedToClient.mockReturnValue(uiSettings);

        await expect(service.enable(request)).rejects.toMatchObject({
          statusCode: 503,
          message: 'AI search is not available: ai_features_off',
        });
        expect(core.savedObjects.getScopedClient).toHaveBeenCalledWith(request);
        expect(esClient.inference.get).not.toHaveBeenCalled();
        expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
      }
    );

    it('schedules the task of the space with the request when there is no task', async () => {
      await service.enable(request);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID }),
        { request }
      );
      expect(taskManager.bulkUpdateState).not.toHaveBeenCalled();
    });

    it('gives sync_in_progress while a run of the task is in progress', async () => {
      taskManager.get.mockResolvedValue(buildTask({}, TaskStatus.Running));

      const error = await service.enable(request).catch((e) => e);

      expect(error).toBeInstanceOf(RuleAiSearchError);
      expect(error).toMatchObject({ reason: 'sync_in_progress', statusCode: 409 });
      expect(taskManager.bulkUpdateState).not.toHaveBeenCalled();
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('asks the existing task for a full sync with a new API key, and runs it soon', async () => {
      taskManager.get.mockResolvedValue(buildTask({ firstSyncComplete: true }));

      await service.enable(request);

      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
      expect(taskManager.bulkUpdateState).toHaveBeenCalledWith([TASK_ID], expect.any(Function), {
        request,
        regenerateApiKey: true,
      });
      const [[, updateState]] = taskManager.bulkUpdateState.mock.calls;
      expect(updateState({ firstSyncComplete: true }, TASK_ID)).toEqual({
        firstSyncComplete: true,
        fullWalkRequestedAt: expect.any(String),
      });
      expect(taskManager.runSoon).toHaveBeenCalledWith(TASK_ID, { requestImmediateClaim: true });
    });

    it('gives an error with the reason and creates no task when AI search cannot run', async () => {
      esClient.inference.get.mockRejectedValue(
        Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
      );

      await expect(service.enable(request)).rejects.toMatchObject({
        reason: 'unavailable',
        statusCode: 503,
        message: 'AI search is not available: models_missing',
      });
      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('search', () => {
    const term = 'credential access';
    const rulesClient = rulesClientMock.create();
    const params = { request, spaceId: SPACE_ID, term, rulesClient };
    const rules = ['first', 'second'].map((id) => getRuleMock(getQueryRuleParams(), { id }));

    beforeEach(() => {
      taskManager.get.mockResolvedValue(buildTask({ firstSyncComplete: true }));
      rulesClient.find.mockReset().mockResolvedValue(getFindResultWithMultiHits({ data: rules }));
      esClient.search.mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          hits: ['first', 'missing', 'second'].map((id) => ({
            _index: RULE_SEARCH_INDEX,
            _source: { rule_uuid: id, text: id },
          })),
        },
      });
    });

    it('requires a completed first sync in the request space', async () => {
      taskManager.get.mockResolvedValue(buildTask({ firstSyncComplete: false }));

      await expect(service.search(params)).rejects.toMatchObject({
        statusCode: 503,
        reason: 'unavailable',
      });
      expect(taskManager.get).toHaveBeenCalledWith(TASK_ID);
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('scopes both retrievers to the space and reranks only rules the user can read', async () => {
      esClient.inference.rerank.mockResolvedValue({
        rerank: [
          { index: 0, relevance_score: 0.3 },
          { index: 1, relevance_score: 0.9 },
        ],
      });

      const result = await service.search(params);

      const filter = [{ term: { type: 'rule' } }, { term: { space_id: SPACE_ID } }];
      const scoped = { standard: { query: { bool: { filter } } } };
      expect(esClient.search.mock.calls[0][0]).toMatchObject({
        index: RULE_SEARCH_INDEX,
        retriever: { rrf: { retrievers: [scoped, scoped] } },
      });
      expect(rulesClient.find).toHaveBeenCalledWith({
        options: expect.objectContaining({ filter: expect.stringContaining('alert:missing') }),
      });
      expect(esClient.inference.rerank.mock.calls[0][0]).toMatchObject({
        inference_id: RULE_SEARCH_RERANK_MODEL,
        query: term,
        input: ['first', 'second'],
      });
      expect(result).toEqual([rules[1], rules[0]]);
    });

    it('restricts candidates to the filtered IDs and rejects a weak best score', async () => {
      esClient.inference.rerank.mockResolvedValue({
        rerank: [{ index: 0, relevance_score: 0.09 }],
      });

      await expect(
        service.search({ ...params, filter: 'alert.attributes.enabled: true' })
      ).resolves.toEqual([]);

      expect(esClient.search.mock.calls[0][0]).toHaveProperty(
        'retriever.rrf.retrievers.1.standard.query.bool.filter.2',
        { terms: { rule_uuid: ['first', 'second'] } }
      );
    });

    it('rejects a filter with more than 10,000 rules before calling the models', async () => {
      rulesClient.find.mockResolvedValue({ ...getEmptyFindResult(), total: 10_001 });

      await expect(
        service.search({ ...params, filter: 'alert.attributes.enabled: true' })
      ).rejects.toMatchObject({
        statusCode: 400,
        reason: 'too_many_filtered_rules',
      });
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('does not turn an empty list of rules with gaps into an unfiltered search', async () => {
      await expect(service.search({ ...params, filterRuleIds: [] })).resolves.toEqual([]);
      expect(rulesClient.find).not.toHaveBeenCalled();
      expect(esClient.search).not.toHaveBeenCalled();
    });
  });

  describe('notifyRulesChanged', () => {
    const now = RUN_AT.getTime() - 60_000;

    beforeEach(() => {
      jest.useFakeTimers({ now });
      taskManager.get.mockResolvedValue(buildTask());
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('requests one immediate claim per space in its own 200 ms window', async () => {
      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(100);
      service.notifyRulesChanged('space-b');
      service.notifyRulesChanged(SPACE_ID);
      expect(taskManager.runSoon).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(100);
      expect(taskManager.runSoon.mock.calls).toEqual([[TASK_ID, { requestImmediateClaim: true }]]);

      await jest.advanceTimersByTimeAsync(100);
      const otherId = ruleSearchSyncTaskId('space-b');
      expect(taskManager.get.mock.calls).toEqual([[TASK_ID], [otherId]]);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(2);
      expect(taskManager.runSoon).toHaveBeenLastCalledWith(otherId, {
        requestImmediateClaim: true,
      });
    });

    it('retries when a run starts between two changes in the same window', async () => {
      taskManager.get.mockResolvedValueOnce({
        ...buildTask({}, TaskStatus.Running),
        startedAt: new Date(now + 50),
      });

      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(100);
      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(100);
      expect(taskManager.runSoon).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(700);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    });

    it('retries after 700 ms when the run started before the change', async () => {
      taskManager.get.mockResolvedValueOnce({
        ...buildTask({}, TaskStatus.Running),
        startedAt: new Date(now - 1_000),
      });

      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(200);
      expect(taskManager.get).toHaveBeenCalledTimes(1);
      expect(taskManager.runSoon).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(699);
      expect(taskManager.runSoon).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(taskManager.runSoon.mock.calls).toEqual([[TASK_ID, { requestImmediateClaim: true }]]);
    });

    it('retries when runSoon finds the task running', async () => {
      taskManager.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError(TASK_ID));

      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(200);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(700);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(2);
    });

    it('combines a runSoon conflict and a new change into one retry', async () => {
      taskManager.runSoon.mockResolvedValueOnce({ id: TASK_ID, forced: false, conflict: true });

      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(200);
      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(699);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(2);
    });

    it.each([
      { reason: 'the task is overdue', task: { runAt: new Date(now - 100) } },
      {
        reason: 'the run started after the change',
        task: { status: TaskStatus.Running, startedAt: new Date(now + 100) },
      },
    ])('leaves the task alone when $reason', async ({ task }) => {
      taskManager.get.mockResolvedValue({ ...buildTask(), ...task });

      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(taskManager.get).toHaveBeenCalledTimes(1);
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('does not retry or request a run when the space has no task', async () => {
      taskManager.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', TASK_ID)
      );

      service.notifyRulesChanged(SPACE_ID);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(taskManager.get).toHaveBeenCalledTimes(1);
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });
  });

  describe('disable', () => {
    it('removes the task and the documents of the space', async () => {
      await service.disable(SPACE_ID);

      expect(taskManager.removeIfExists).toHaveBeenCalledWith(TASK_ID);
      expect(esClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [{ term: { type: 'rule' } }, { term: { space_id: SPACE_ID } }],
              must_not: [{ terms: { rule_uuid: [] } }],
            },
          },
        })
      );
    });
  });
});
