/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { createProductFeaturesServiceMock } from '../../../../../product_features_service/mocks';
import { RuleAiSearchError } from './errors';
import { RuleAiSearchService } from './rule_ai_search_service';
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
): ConcreteTaskInstance => ({
  id: TASK_ID,
  taskType: RULE_SEARCH_SYNC_TASK_TYPE,
  params: {},
  state: { ...stateSchemaByVersion[1].up({}), ...state },
  status,
  attempts: 0,
  ownerId: null,
  runAt: RUN_AT,
  scheduledAt: RUN_AT,
  startedAt: null,
  retryAt: null,
  userScope: { apiKeyId: 'key-1', apiKeyCreatedByUser: false, userName: 'admin-user' },
});

const notFound = () => SavedObjectsErrorHelpers.createGenericNotFoundError('task', TASK_ID);

describe('RuleAiSearchService', () => {
  const request = httpServerMock.createKibanaRequest({ spaceId: SPACE_ID });
  let core: ReturnType<typeof coreMock.createStart>;
  let esClient: ElasticsearchClientMock;
  let licensing: ReturnType<typeof licensingMock.createStart>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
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
    taskManager.get.mockRejectedValue(notFound());
    taskManager.bulkUpdateState.mockResolvedValue({ tasks: [], errors: [] });
    taskManager.runSoon.mockResolvedValue({ id: TASK_ID, forced: false });

    service = new RuleAiSearchService({
      logger: loggingSystemMock.createLogger(),
      productFeaturesService: createProductFeaturesServiceMock(),
    });
    service.start({ core, licensing, taskManager });
  });

  describe('getStatus', () => {
    it('says AI search is off when the space has no task', async () => {
      const status = await service.getStatus({ request, spaceId: SPACE_ID });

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

      const status = await service.getStatus({ request, spaceId: SPACE_ID });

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
          rules_read: 30,
          rules_written: 6,
          rules_time_updated: 4,
          model_calls: 1,
          rules_deleted: 2,
          error: undefined,
        },
        full_sync: { started_at: '2026-12-24T10:00:00.000Z', rules_read: 400 },
        failed_rules: [],
        next_run_at: RUN_AT.toISOString(),
      });
    });

    it('says a first sync failed and gives no next run while a run is in progress', async () => {
      taskManager.get.mockResolvedValue(
        buildTask(
          {
            lastRun: {
              startedAt: '2026-12-24T10:00:00.000Z',
              durationMs: 10,
              read: 0,
              skipped: 0,
              timeUpdated: 0,
              written: 0,
              modelCalls: 0,
              deleted: 0,
              error: 'inference service unavailable',
            },
          },
          TaskStatus.Running
        )
      );

      const status = await service.getStatus({ request, spaceId: SPACE_ID });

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

      const status = await service.getStatus({ request, spaceId: SPACE_ID });

      expect(status).toMatchObject({ unavailable_reason: 'license', enabled: true });
    });

    it('gives the reason models_missing when an inference endpoint does not exist', async () => {
      esClient.inference.get.mockRejectedValue(
        Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
      );

      const status = await service.getStatus({ request, spaceId: SPACE_ID });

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

      const { failed_rules: failedRules } = await service.getStatus({
        request,
        spaceId: SPACE_ID,
      });

      expect(failedRules).toEqual([
        { id: 'rule-3', error: 'bad text', attempts: 3 },
        { id: 'rule-4', error: 'bad text', attempts: 5 },
      ]);
    });
  });

  describe('enable', () => {
    it('schedules the task of the space with the request when there is no task', async () => {
      await service.enable({ request });

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: TASK_ID,
          taskType: RULE_SEARCH_SYNC_TASK_TYPE,
          schedule: { interval: '5m' },
        }),
        { request }
      );
      expect(taskManager.bulkUpdateState).not.toHaveBeenCalled();
    });

    it('gives sync_in_progress while a run of the task is in progress', async () => {
      taskManager.get.mockResolvedValue(buildTask({}, TaskStatus.Running));

      const error = await service.enable({ request }).catch((e) => e);

      expect(error).toBeInstanceOf(RuleAiSearchError);
      expect(error).toMatchObject({ reason: 'sync_in_progress', statusCode: 409 });
      expect(taskManager.bulkUpdateState).not.toHaveBeenCalled();
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('asks the existing task for a full sync with a new API key, and runs it soon', async () => {
      taskManager.get.mockResolvedValue(buildTask({ firstSyncComplete: true }));

      await service.enable({ request });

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

      const error = await service.enable({ request }).catch((e) => e);

      expect(error).toMatchObject({
        reason: 'unavailable',
        statusCode: 503,
        message: 'AI search is not available: models_missing',
      });
      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('disable', () => {
    it('removes the task and the documents of the space', async () => {
      await service.disable({ spaceId: SPACE_ID });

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
